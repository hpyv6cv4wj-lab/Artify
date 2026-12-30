const $ = id => document.getElementById(id);
let user = null, configured = false, projects = [], stage = null, editor = null;
let registering = false, pending = null, undo = [], toastTimer;
const canvas = $('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
function toast(message) {
  $('toast').textContent = message; $('toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 3600);
}
async function api(path, method = 'GET', data) {
  const options = { method, credentials: 'same-origin' };
  if (data !== undefined) { options.headers = { 'Content-Type': 'application/json' }; options.body = JSON.stringify(data); }
  const response = await fetch('/api/' + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
function run(fn) { return (...args) => Promise.resolve().then(() => fn(...args)).catch(e => toast(e.message || 'Something went wrong.')); }
function busy(button, value, label) {
  if (value) { button.dataset.previous = button.textContent; button.disabled = true; button.textContent = label; }
  else { button.disabled = false; button.textContent = button.dataset.previous || button.textContent; }
}
function showView(view) {
  $('studio').classList.toggle('hidden', view !== 'studio');
  $('gallery').classList.toggle('hidden', view !== 'gallery');
  $('crumb').textContent = view === 'studio' ? 'Imagination' : 'My gallery';
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'gallery' && user) run(loadProjects)();
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).close());
document.querySelectorAll('[data-prompt]').forEach(b => b.onclick = () => {
  $('prompt').value = b.dataset.prompt; $('prompt').dispatchEvent(new Event('input')); $('prompt').focus();
});
$('prompt').oninput = () => { $('count').textContent = $('prompt').value.length + ' / 4000'; };
$('prompt').onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') $('createBtn').click(); };
function updateAccount() {
  $('topAccount').textContent = user ? 'Account' : 'Sign in';
  $('accountName').textContent = user ? user.email : 'Your account';
  $('accountSub').textContent = user ? 'Personal workspace' : 'Sign in to save';
  $('avatar').textContent = user ? user.email[0].toUpperCase() : 'A';
  $('indicator').classList.toggle('ready', configured);
  $('connectionStatus').textContent = configured ? 'Key configured' : 'Setup required';
  $('connectionDetails').textContent = configured ? 'An API key is configured on the server. Generation will verify access with OpenAI.' : 'Sign in to your Artify account to enter an API key for this local session.';
}
async function refreshSession() {
  const result = await api('session'); user = result.user; configured = result.configured; updateAccount();
  $('keyForm').classList.toggle('hidden', !result.localSetup || configured || !user);
}
function authMode(create) {
  registering = create;
  $('authTitle').textContent = create ? 'Create your account' : 'Sign in to Artify';
  $('authDescription').textContent = create ? 'Create a local account to save your work on this server.' : 'Access your saved creations on this server.';
  $('authSubmit').textContent = create ? 'Create account →' : 'Sign in →';
  $('authSwitch').textContent = create ? 'Already have an account? Sign in' : 'Create an account';
  $('password').autocomplete = create ? 'new-password' : 'current-password';
  $('authError').textContent = '';
}
function requireUser(action) {
  if (user) return action();
  pending = action; authMode(false); $('authDialog').showModal();
}
function account() {
  if (user) { $('accountEmail').textContent = user.email; $('accountDialog').showModal(); }
  else { pending = null; authMode(false); $('authDialog').showModal(); }
}
$('accountBtn').onclick = account; $('topAccount').onclick = account;
$('authSwitch').onclick = () => authMode(!registering);
$('authDialog').addEventListener('close', () => { pending = null; $('password').value = ''; });
$('authForm').onsubmit = async e => {
  e.preventDefault(); $('authSubmit').disabled = true; $('authError').textContent = '';
  try {
    const result = await api(registering ? 'register' : 'login', 'POST', { email: $('email').value, password: $('password').value });
    user = result.user; updateAccount();
    const action = pending; pending = null; $('authDialog').close(); $('authForm').reset();
    await refreshSession(); await loadProjects(); toast('Signed in.');
    if (action) await action();
  } catch (error) { if ($('authDialog').open) $('authError').textContent = error.message; else toast(error.message); }
  finally { $('authSubmit').disabled = false; }
};
$('logoutBtn').onclick = run(async () => {
  await api('logout', 'POST', {}); user = null; projects = []; stage = null; editor = null;
  $('accountDialog').close(); if ($('editorDialog').open) $('editorDialog').close();
  setStage(null); updateAccount(); renderProjects(); showView('studio'); toast('Signed out.');
});
$('connectionBtn').onclick = () => $('connectionDialog').showModal();
$('keyForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('configure-key', 'POST', { key: $('apiKey').value });
    $('apiKey').value = ''; await refreshSession(); toast('API key configured for this session.');
    $('connectionDialog').close();
  } catch (error) { toast(error.message); }
};
$('refreshConnection').onclick = run(async () => { await refreshSession(); toast(configured ? 'Server key is configured.' : 'Server key is not configured.'); });
function setStage(item) {
  stage = item;
  $('stageImage').src = item ? item.image : '/artwork.svg';
  $('stageImage').alt = item ? item.title : 'Abstract lavender ribbon artwork';
  $('stageTag').replaceChildren();
  const dot = document.createElement('span'); $('stageTag').append(dot, item ? 'Creation' : 'Studio sample');
  $('stageKicker').textContent = item ? 'Current artwork' : 'Featured artwork';
  $('stageTitle').textContent = item ? item.title : 'Lavender study';
}
async function generate() {
  const prompt = $('prompt').value.trim();
  if (!prompt) { toast('Describe your image first.'); $('prompt').focus(); return; }
  if (!configured) { $('connectionDialog').showModal(); return; }
  busy($('createBtn'), true, 'Generating…');
  try {
    const result = await api('generate', 'POST', { prompt, size: $('size').value });
    const item = { image: result.image, title: prompt.slice(0, 55), prompt };
    setStage(item); await openEditor(item); toast('Image generated. Save it to keep it.');
  } finally { busy($('createBtn'), false); }
}
$('createBtn').onclick = run(() => requireUser(generate));
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image(); image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not open this image.')); image.src = src;
  });
}
function resetControls() {
  for (const id of ['brightness','contrast','saturation']) { $(id).value = 100; $(id + 'Val').textContent = '100%'; }
  $('caption').value = ''; $('editPrompt').value = '';
}
async function openEditor(item) {
  const image = await loadImage(item.image);
  if (image.naturalWidth * image.naturalHeight > 16000000) throw new Error('Image is too large to edit. Resize it below 16 megapixels.');
  canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
  ctx.drawImage(image, 0, 0); editor = { ...item }; undo = [];
  if (typeof paintReset === 'function') await paintReset(item.layers);
  $('projectTitle').value = item.title || 'Untitled'; resetControls();
  $('editorDialog').showModal();
}
$('editBtn').onclick = run(async () => {
  if (stage) return openEditor(stage);
  const image = await loadImage('/artwork.svg');
  const temp = document.createElement('canvas'); temp.width = 800; temp.height = 620;
  temp.getContext('2d').drawImage(image, 0, 0, 800, 620);
  return openEditor({ image: temp.toDataURL('image/png'), title: 'Lavender study', prompt: '' });
});
for (const id of ['brightness','contrast','saturation']) $(id).oninput = () => $(id + 'Val').textContent = $(id).value + '%';
function snapshot() {
  undo.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
  if (undo.length > 6) undo.shift();
}
$('applyBtn').onclick = run(() => {
  snapshot();
  const temp = document.createElement('canvas'); temp.width = canvas.width; temp.height = canvas.height;
  temp.getContext('2d').drawImage(canvas, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.filter = 'brightness(' + $('brightness').value + '%) contrast(' + $('contrast').value + '%) saturate(' + $('saturation').value + '%)';
  ctx.drawImage(temp, 0, 0); ctx.filter = 'none';
  const caption = $('caption').value.trim();
  if (caption) {
    const font = Math.max(20, Math.round(canvas.width / 25));
    ctx.font = '600 ' + font + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = font / 7; ctx.strokeStyle = '#222b'; ctx.fillStyle = '#fff';
    const y = canvas.height - font * .6;
    ctx.strokeText(caption, canvas.width / 2, y, canvas.width * .9);
    ctx.fillText(caption, canvas.width / 2, y, canvas.width * .9);
  }
  resetControls(); toast('Changes applied.');
  if (typeof paintReset === 'function') paintReset();
});
$('undoBtn').onclick = () => {
  if (typeof paintUndo === 'function' && paintUndo()) return;
  if (!undo.length) return toast('Nothing to undo.');
  const previous = undo.pop(); canvas.width = previous.width; canvas.height = previous.height;
  ctx.putImageData(previous, 0, 0); if (typeof paintReset === 'function') paintReset(); toast('Last change undone.');
};
function canvasCopy() {
  const copy = document.createElement('canvas'); copy.width = canvas.width; copy.height = canvas.height;
  copy.getContext('2d').drawImage(canvas, 0, 0); return copy;
}
$('rotateBtn').onclick = run(() => {
  snapshot(); const copy = canvasCopy(); canvas.width = copy.height; canvas.height = copy.width;
  ctx.translate(canvas.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(copy, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0); if (typeof paintReset === 'function') paintReset(); toast('Rotated.');
});
$('cropBtn').onclick = run(() => {
  snapshot(); const copy = canvasCopy(), side = Math.min(copy.width, copy.height);
  canvas.width = side; canvas.height = side;
  ctx.drawImage(copy, (copy.width - side) / 2, (copy.height - side) / 2, side, side, 0, 0, side, side);
  if (typeof paintReset === 'function') paintReset();
  toast('Cropped to a centered square.');
});
function editorData() {
  return { image: canvas.toDataURL('image/png'), title: $('projectTitle').value.trim() || 'Untitled', prompt: editor?.prompt || '', layers: typeof paintExport === 'function' ? paintExport() : [] };
}
async function saveEditor(asCopy = false) {
  const data = editorData(); const id = asCopy ? null : editor?.id;
  busy($('saveEditor'), true, 'Saving…');
  try {
    const result = await api(id ? 'projects/' + id : 'projects', id ? 'PUT' : 'POST', data);
    editor = { ...data, ...result.project }; setStage(editor);
    await loadProjects(); toast('Saved to your gallery.');
  } finally { busy($('saveEditor'), false); }
}
$('saveEditor').onclick = run(() => requireUser(saveEditor));
$('copyEditor').onclick = run(() => requireUser(() => saveEditor(true)));
function download(blob, filename) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function filename() { return ($('projectTitle').value.trim() || 'artify').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80); }
$('exportPng').onclick = run(() => canvas.toBlob(blob => { if (blob) download(blob, filename() + '.png'); else toast('Export failed.'); }, 'image/png'));
$('exportJson').onclick = run(() => {
  const data = { format: 'artify-project', version: 1, ...editorData() };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), filename() + '.artify.json');
});
$('aiEdit').onclick = run(() => requireUser(async () => {
  const prompt = $('editPrompt').value.trim();
  if (!prompt) return toast('Describe the edit first.');
  if (!configured) { toast('Configure the server API key first.'); return; }
  busy($('aiEdit'), true, 'Editing…');
  try {
    const result = await api('generate', 'POST', { prompt, image: canvas.toDataURL('image/png') });
    const image = await loadImage(result.image);
    snapshot();
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    if (typeof paintReset === 'function') paintReset();
    $('editPrompt').value = ''; toast('AI edit ready. Save to keep it.');
  } finally { busy($('aiEdit'), false); }
}));
function element(tag, text, className) {
  const el = document.createElement(tag); if (text !== undefined) el.textContent = text;
  if (className) el.className = className; return el;
}
function renderProjects() {
  for (const [id, list] of [['recentGrid', projects.slice(0, 3)], ['galleryGrid', projects]]) {
    const grid = $(id); grid.replaceChildren();
    if (!list.length) {
      const empty = element('div', undefined, 'empty'), tile = element('span', '✦', 'icon-tile');
      const copy = element('div'); copy.append(element('strong', 'No saved creations yet'),
        element('p', user ? 'Generate an image or import a file to get started.' : 'Sign in to keep your creations in your gallery.'));
      empty.append(tile, copy); grid.append(empty); continue;
    }
    for (const p of list) {
      const card = element('article', undefined, 'project'), image = element('img');
      image.src = '/api/projects/' + p.id + '/image'; image.alt = p.title; image.loading = 'lazy';
      const info = element('div', undefined, 'project-info'), copy = element('div'), actions = element('div', undefined, 'project-actions');
      copy.append(element('strong', p.title), element('small', new Date(p.updated).toLocaleDateString()));
      const open = element('button', 'Open'), remove = element('button', 'Delete');
      open.onclick = run(async () => {
        const response = await fetch(image.src); if (!response.ok) throw new Error('Could not open project.');
        const src = await blobData(await response.blob());
        const { layers } = await api('projects/' + p.id);
        await openEditor({ ...p, image: src, layers });
      });
      remove.onclick = run(async () => {
        if (!confirm('Delete "' + p.title + '" from your gallery? This cannot be undone.')) return;
        await api('projects/' + p.id, 'DELETE'); await loadProjects(); toast('Project deleted.');
      });
      actions.append(open, remove); info.append(copy, actions); card.append(image, info); grid.append(card);
    }
  }
}
async function loadProjects() { projects = user ? (await api('projects')).projects : []; renderProjects(); }
function blobData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read file.')); reader.readAsDataURL(blob);
  });
}
document.querySelectorAll('.importBtn').forEach(b => b.onclick = () => $('fileInput').click());
$('fileInput').onchange = run(async () => {
  const file = $('fileInput').files[0]; $('fileInput').value = ''; if (!file) return;
  if (file.size > 47 * 1024 * 1024) throw new Error('File is too large.');
  let item;
  if (file.name.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(await file.text());
    if (data.format !== 'artify-project' || data.version !== 1 || typeof data.image !== 'string') throw new Error('Unsupported project file.');
    item = { image: data.image, title: String(data.title || 'Imported').slice(0, 100), prompt: String(data.prompt || '').slice(0, 4000), layers: Array.isArray(data.layers) ? data.layers : [] };
  } else {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG, WebP or Artify project file.');
    item = { image: await blobData(file), title: file.name.replace(/\.[^.]+$/, ''), prompt: '' };
  }
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(item.image)) throw new Error('Invalid project image.');
  await openEditor(item); toast('Imported. Save to add it to your gallery.');
});
run(async () => { await refreshSession(); await loadProjects(); })();
