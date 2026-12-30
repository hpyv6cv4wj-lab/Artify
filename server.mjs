import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.ARTIFY_DATA_DIR || join(root, '.artify-data');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, 'artify.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, prompt TEXT NOT NULL, image BLOB NOT NULL, mime TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS projects_owner ON projects(user_id, updated);`);
db.exec('CREATE TABLE IF NOT EXISTS project_layers(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, layers TEXT NOT NULL)');
const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const passwordHash = (password, salt) => scryptSync(password, salt, 64);
const fail = (status, message) => Object.assign(new Error(message), { status });
const attempts = new Map();
let runtimeKey = process.env.OPENAI_API_KEY || '';
function limit(key, max, duration) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.until < now) { attempts.set(key, { count: 1, until: now + duration }); return; }
  if (++entry.count > max) throw fail(429, 'Too many requests. Please try again later.');
}
setInterval(() => { const now = Date.now(); for (const [k,v] of attempts) if (v.until < now) attempts.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now); }, 60000).unref();
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(body));
}
async function json(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415, 'JSON required.');
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 48 * 1024 * 1024) throw fail(413, 'File is too large.'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw fail(400, 'Invalid JSON.'); }
}
function currentUser(req) {
  const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('artify_session='));
  if (!cookie) return null;
  const value = cookie.slice('artify_session='.length);
  if (!/^[a-f0-9]{64}$/.test(value)) return null;
  return db.prepare('SELECT users.id, users.email FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=? AND expires>?').get(hash(value), Date.now()) || null;
}
function sessionCookie(value, age) {
  return 'artify_session=' + value + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age + (process.env.ARTIFY_SECURE_COOKIE === '1' ? '; Secure' : '');
}
function startSession(res, user) {
  const value = token(); const age = 60 * 60 * 24 * 14;
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(value), user.id, Date.now() + age * 1000);
  send(res, 200, { user: { email: user.email } }, { 'Set-Cookie': sessionCookie(value, age) });
}
function imageData(value) {
  if (typeof value !== 'string') throw fail(400, 'Image required.');
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) throw fail(400, 'Use a PNG, JPEG or WebP image.');
  const bytes = Buffer.from(match[2], 'base64');
  const valid = (match[1] === 'image/png' && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
    (match[1] === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (match[1] === 'image/webp' && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP');
  if (!valid || bytes.length > 14 * 1024 * 1024) throw fail(400, 'Invalid or oversized image.');
  return { bytes, mime: match[1] };
}
function string(value, max, fallback = '') { return typeof value === 'string' ? value.trim().slice(0, max) || fallback : fallback; }
function saveLayers(id, layers) {
  if (layers === undefined) return;
  if (!Array.isArray(layers) || layers.length > 8) throw fail(400, 'Invalid layers.');
  const clean = layers.map(layer => {
    imageData(layer.image);
    return { image: layer.image, name: string(layer.name, 60, 'Layer'), visible: layer.visible !== false,
      opacity: Math.max(0, Math.min(1, Number(layer.opacity) || 0)) };
  });
  db.prepare('INSERT OR REPLACE INTO project_layers VALUES(?,?)').run(id, JSON.stringify(clean));
}
async function generate(req, res, user, body) {
  const key = runtimeKey;
  if (!key) throw fail(503, 'Set OPENAI_API_KEY on the Artify server to enable image generation.');
  const prompt = string(body.prompt, 4000);
  if (!prompt) throw fail(400, 'Enter a prompt first.');
  limit('generation:' + user.id, 12, 3600000);
  const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
  const headers = { Authorization: 'Bearer ' + key };
  let payload, endpoint;
  const safety = hash('artify:' + user.id + ':' + user.email);
  if (body.image) {
    const { bytes, mime } = imageData(body.image);
    payload = new FormData();
    payload.set('model', model); payload.set('prompt', prompt); payload.set('size', 'auto');
    payload.set('safety_identifier', safety);
    payload.set('image', new Blob([bytes], { type: mime }), 'input.' + (mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]));
    endpoint = 'edits';
  } else {
    const size = ['1024x1024','1536x1024','1024x1536'].includes(body.size) ? body.size : '1024x1024';
    payload = JSON.stringify({ model, prompt, size, n: 1, safety_identifier: safety });
    headers['Content-Type'] = 'application/json'; endpoint = 'generations';
  }
  let response;
  try { response = await fetch('https://api.openai.com/v1/images/' + endpoint, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(300000) }); }
  catch { throw fail(502, 'Could not reach OpenAI. Please try again.'); }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw fail(502, 'OpenAI rejected the server key or model access.');
    if (response.status === 429) throw fail(429, 'OpenAI rate or quota limit reached.');
    throw fail(502, 'OpenAI could not complete the image request. Check the prompt and server configuration.');
  }
  const result = await response.json();
  if (!result.data?.[0]?.b64_json) throw fail(502, 'OpenAI returned no image.');
  send(res, 200, { image: 'data:image/png;base64,' + result.data[0].b64_json });
}
const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || '';
    const allowedHost = process.env.ARTIFY_HOSTNAME || 'localhost';
    const hostname = new URL('http://' + host).hostname;
    if (![allowedHost, 'localhost', '127.0.0.1', '[::1]'].includes(hostname)) throw fail(403, 'Host not allowed.');
    const url = new URL(req.url, 'http://' + host);
    if (!['GET','HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      if (!origin || new URL(origin).host !== host || req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, 'Same-origin request required.');
    }
    if (!url.pathname.startsWith('/api/')) {
      const files = { '/': ['index.html','text/html'], '/index.html': ['index.html','text/html'], '/styles.css': ['styles.css','text/css'], '/app.js': ['app.js','text/javascript'], '/paint.js': ['paint.js','text/javascript'], '/artwork.svg': ['artwork.svg','image/svg+xml'] };
      const file = files[url.pathname];
      if (!file || !['GET','HEAD'].includes(req.method)) throw fail(404, 'Not found.');
      res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        'Cache-Control': 'no-cache', 'Referrer-Policy': 'same-origin' });
      res.end(req.method === 'HEAD' ? undefined : readFileSync(join(root, file[0]))); return;
    }
    const user = currentUser(req);
    if (url.pathname === '/api/session' && req.method === 'GET') return send(res, 200, { user: user ? { email: user.email } : null, configured: Boolean(runtimeKey), localSetup: !process.env.OPENAI_API_KEY && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !process.env.ARTIFY_BIND });
    if (['/api/register','/api/login'].includes(url.pathname) && req.method === 'POST') {
      limit('auth:' + req.socket.remoteAddress, 30, 900000);
      const body = await json(req);
      const email = string(body.email, 254).toLowerCase(); const password = body.password;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 10 || password.length > 128) throw fail(400, 'Use a valid email and a password of 10–128 characters.');
      if (url.pathname === '/api/register') {
        const salt = token(); const digest = passwordHash(password, salt).toString('hex');
        try { const result = db.prepare('INSERT INTO users(email,salt,hash) VALUES(?,?,?)').run(email, salt, digest);
          return startSession(res, { id: Number(result.lastInsertRowid), email }); }
        catch (e) { if (String(e.message).includes('UNIQUE')) throw fail(409, 'That account already exists.'); throw e; }
      }
      const account = db.prepare('SELECT * FROM users WHERE email=?').get(email);
      const digest = passwordHash(password, account?.salt || '0000000000000000');
      if (!account || !timingSafeEqual(digest, Buffer.from(account.hash, 'hex'))) throw fail(401, 'Email or password is incorrect.');
      return startSession(res, account);
    }
    if (!user) throw fail(401, 'Sign in to continue.');
    if (url.pathname === '/api/configure-key' && req.method === 'POST') {
      if (runtimeKey || process.env.ARTIFY_BIND || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
        throw fail(403, 'Key setup is available only on the local server.');
      limit('key-setup:' + user.id, 10, 900000);
      const body = await json(req); const key = string(body.key, 512);
      if (!key.startsWith('sk-') || /\s/.test(key)) throw fail(400, 'Enter a valid OpenAI API key.');
      runtimeKey = key; return send(res, 200, { configured: true });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const value = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('artify_session=')).slice(15);
      db.prepare('DELETE FROM sessions WHERE token=?').run(hash(value));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }
    if (url.pathname === '/api/generate' && req.method === 'POST') return await generate(req, res, user, await json(req));
    if (url.pathname === '/api/projects' && req.method === 'GET') {
      return send(res, 200, { projects: db.prepare('SELECT id,title,prompt,mime,updated FROM projects WHERE user_id=? ORDER BY updated DESC').all(user.id) });
    }
    if (url.pathname === '/api/projects' && req.method === 'POST') {
      const body = await json(req); const { bytes, mime } = imageData(body.image);
      const id = token(); const updated = Date.now(); const title = string(body.title, 100, 'Untitled'); const prompt = string(body.prompt, 4000);
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO projects VALUES(?,?,?,?,?,?,?)').run(id, user.id, title, prompt, bytes, mime, updated);
        saveLayers(id, body.layers); db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 201, { project: { id, title, prompt, mime, updated } });
    }
    const match = /^\/api\/projects\/([a-f0-9]{64})(\/image)?$/.exec(url.pathname);
    if (match) {
      const project = db.prepare('SELECT * FROM projects WHERE id=? AND user_id=?').get(match[1], user.id);
      if (!project) throw fail(404, 'Project not found.');
      if (!match[2] && req.method === 'GET') {
        const row = db.prepare('SELECT layers FROM project_layers WHERE project_id=?').get(project.id);
        return send(res, 200, { layers: row ? JSON.parse(row.layers) : [] });
      }
      if (match[2] && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': project.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(Buffer.from(project.image)); return;
      }
      if (!match[2] && req.method === 'DELETE') {
        db.prepare('DELETE FROM projects WHERE id=? AND user_id=?').run(project.id, user.id); return send(res, 200, { ok: true });
      }
      if (!match[2] && req.method === 'PUT') {
        const body = await json(req); const { bytes, mime } = imageData(body.image);
        const title = string(body.title, 100, 'Untitled'); const prompt = string(body.prompt, 4000); const updated = Date.now();
        db.exec('BEGIN');
        try {
          db.prepare('UPDATE projects SET title=?,prompt=?,image=?,mime=?,updated=? WHERE id=? AND user_id=?').run(title, prompt, bytes, mime, updated, project.id, user.id);
          saveLayers(project.id, body.layers); db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return send(res, 200, { project: { id: project.id, title, prompt, mime, updated } });
      }
    }
    throw fail(404, 'Not found.');
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'An unexpected server error occurred.' });
  }
});
server.listen(Number(process.env.PORT || 3000), process.env.ARTIFY_BIND || '127.0.0.1', () => {
  console.log('Artify is running at http://localhost:' + server.address().port);
});
