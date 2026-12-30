let paintLayers = [], activeLayer = 0, paintTool = 'brush', paintHistory = [], paintRedo = [], gesture = null, paintReady = false;
const paintCanvas = id => document.getElementById(id);
function surface(w = canvas.width, h = canvas.height) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
function copySurface(source) {
  const c = surface(source.width, source.height); c.getContext('2d').drawImage(source, 0, 0); return c;
}
function makeLayer(name, source = null) {
  const c = surface(); if (source) c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return { name, canvas: c, visible: true, opacity: 1 };
}
async function paintReset(saved) {
  paintReady = false; gesture = null; paintHistory = []; paintRedo = []; activeLayer = 0;
  if (Array.isArray(saved) && saved.length && saved.length <= 8) {
    try {
      const restored = [];
      for (const layer of saved) {
        if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(layer.image)) throw new Error('Invalid layer');
        const img = await loadImage(layer.image), entry = makeLayer(String(layer.name || 'Layer').slice(0, 60), img);
        entry.visible = layer.visible !== false; entry.opacity = Math.max(0, Math.min(1, Number(layer.opacity ?? 1)));
        restored.push(entry);
      }
      paintLayers = restored;
    } catch { paintLayers = [makeLayer('Background', canvas)]; toast('Layers could not be restored. Using the merged image.'); }
  } else paintLayers = [makeLayer('Background', canvas)];
  paintReady = true; renderPaint(); fitCanvas();
}
function renderPaint(preview) {
  if (!paintReady) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  paintLayers.forEach((layer, i) => {
    if (!layer.visible) return;
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(i === activeLayer && preview ? preview : layer.canvas, 0, 0);
  });
  ctx.globalAlpha = 1;
}
function rememberPaint() {
  paintRedo = [];
  const layers = paintLayers.map(l => ({ ...l, canvas: copySurface(l.canvas) }));
  paintHistory.push({ layers, active: activeLayer });
  const max = Math.max(1, Math.min(6, Math.floor(24000000 / (canvas.width * canvas.height * Math.max(1, layers.length)))));
  if (paintHistory.length > max) paintHistory.shift();
}
function paintUndo() {
  if (!paintHistory.length) return false;
  paintRedo.push({ layers: paintLayers, active: activeLayer });
  const old = paintHistory.pop(); paintLayers = old.layers; activeLayer = old.active;
  renderPaint(); renderLayers(); toast('Last paint action undone.'); return true;
}
$('redoPaint').onclick = () => {
  if (!paintRedo.length) return toast('Nothing to redo.');
  paintHistory.push({ layers: paintLayers, active: activeLayer });
  const next = paintRedo.pop(); paintLayers = next.layers; activeLayer = next.active;
  renderPaint(); renderLayers(); toast('Paint action redone.');
};
document.querySelectorAll('[data-color]').forEach(b => b.onclick = () => $('paintColor').value = b.dataset.color);
function paintExport() {
  if (!paintReady) return [];
  return paintLayers.map(l => ({ name: l.name, visible: l.visible, opacity: l.opacity, image: l.canvas.toDataURL('image/png') }));
}
function renderLayers() {
  const list = $('layerList'); list.replaceChildren();
  for (let i = paintLayers.length - 1; i >= 0; i--) {
    const layer = paintLayers[i], row = document.createElement('div');
    row.className = 'layer-row' + (i === activeLayer ? ' active' : '');
    const visible = document.createElement('button'); visible.textContent = layer.visible ? '◉' : '○';
    visible.title = 'Toggle visibility'; visible.onclick = () => { rememberPaint(); layer.visible = !layer.visible; renderPaint(); renderLayers(); };
    const name = document.createElement('button'); name.className = 'layer-name'; name.textContent = layer.name;
    name.onclick = () => { activeLayer = i; renderLayers(); };
    const opacity = document.createElement('input'); opacity.type = 'range'; opacity.min = 0; opacity.max = 100;
    opacity.value = Math.round(layer.opacity * 100); opacity.title = 'Layer opacity';
    opacity.onpointerdown = () => rememberPaint();
    opacity.oninput = () => { layer.opacity = Number(opacity.value) / 100; renderPaint(); };
    row.append(visible, name, opacity); list.append(row);
  }
}
function selectTool(tool) {
  paintTool = tool;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('selected', b.dataset.tool === tool));
}
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => selectTool(b.dataset.tool));
$('addLayer').onclick = () => {
  if (!paintReady) return;
  if (paintLayers.length >= 8) return toast('A project can have up to 8 layers.');
  rememberPaint(); paintLayers.splice(activeLayer + 1, 0, makeLayer('Layer ' + (paintLayers.length + 1)));
  activeLayer++; renderPaint(); renderLayers();
};
function moveLayer(direction) {
  const target = activeLayer + direction;
  if (target < 0 || target >= paintLayers.length) return;
  rememberPaint(); [paintLayers[activeLayer], paintLayers[target]] = [paintLayers[target], paintLayers[activeLayer]];
  activeLayer = target; renderPaint(); renderLayers();
}
$('layerUp').onclick = () => moveLayer(1); $('layerDown').onclick = () => moveLayer(-1);
$('removeLayer').onclick = () => {
  if (paintLayers.length < 2) return toast('Keep at least one layer.');
  rememberPaint(); paintLayers.splice(activeLayer, 1); activeLayer = Math.max(0, activeLayer - 1); renderPaint(); renderLayers();
};
$('brushSize').oninput = () => $('sizeVal').textContent = $('brushSize').value + ' px';
$('paintOpacity').oninput = () => $('opacityVal').textContent = $('paintOpacity').value + '%';
function point(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) * canvas.width / rect.width, y: (e.clientY - rect.top) * canvas.height / rect.height, pressure: e.pressure || .5 };
}
function brushSegment(target, from, to) {
  const c = target.getContext('2d'), size = Number($('brushSize').value), style = $('brushStyle').value;
  c.save(); c.globalAlpha = Number($('paintOpacity').value) / 100;
  c.strokeStyle = c.fillStyle = $('paintColor').value;
  c.globalCompositeOperation = paintTool === 'eraser' ? 'destination-out' : 'source-over';
  const width = paintTool === 'pencil' ? Math.max(1, size / 5) : size;
  if (style === 'airbrush' && paintTool === 'brush') {
    const distance = Math.hypot(to.x - from.x, to.y - from.y), steps = Math.max(1, Math.ceil(distance / Math.max(1, width / 7)));
    for (let i = 0; i <= steps; i++) {
      const x = from.x + (to.x - from.x) * i / steps, y = from.y + (to.y - from.y) * i / steps;
      const g = c.createRadialGradient(x, y, 0, x, y, width / 2);
      g.addColorStop(0, $('paintColor').value + '70'); g.addColorStop(1, $('paintColor').value + '00');
      c.fillStyle = g; c.fillRect(x - width / 2, y - width / 2, width, width);
    }
  } else {
    if (style === 'marker' && paintTool === 'brush') { c.globalAlpha *= .5; c.lineCap = 'square'; }
    else c.lineCap = style === 'square' && paintTool === 'brush' ? 'square' : 'round';
    c.lineJoin = 'round'; c.lineWidth = width; c.beginPath();
    c.moveTo(from.x, from.y); c.lineTo(to.x + .01, to.y + .01); c.stroke();
  }
  c.restore();
}
function drawShape(target, a, b) {
  const c = target.getContext('2d'); c.save(); c.globalAlpha = Number($('paintOpacity').value) / 100;
  c.strokeStyle = $('paintColor').value; c.lineWidth = Number($('brushSize').value); c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();
  if (paintTool === 'line') { c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); }
  if (paintTool === 'rect') c.rect(a.x, a.y, b.x - a.x, b.y - a.y);
  if (paintTool === 'ellipse') c.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2 || .1, Math.abs(b.y - a.y) / 2 || .1, 0, 0, Math.PI * 2);
  if ($('shapeFill').checked && ['rect','ellipse'].includes(paintTool)) { c.fillStyle = $('paintColor').value; c.fill(); }
  c.stroke(); c.restore();
}
function floodFill(target, p) {
  const c = target.getContext('2d'), w = target.width, h = target.height, x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const image = c.getImageData(0, 0, w, h), d = image.data, start = y * w + x, k = start * 4;
  const original = Array.from(d.slice(k, k + 4)), color = $('paintColor').value;
  const rgb = [1,3,5].map(i => parseInt(color.slice(i, i + 2), 16)), alpha = Number($('paintOpacity').value) / 100;
  const visited = new Uint8Array(w * h), queue = new Int32Array(w * h); let head = 0, tail = 0;
  const add = n => {
    if (visited[n]) return; visited[n] = 1; const j = n * 4;
    if (Math.abs(d[j]-original[0]) > 24 || Math.abs(d[j+1]-original[1]) > 24 ||
      Math.abs(d[j+2]-original[2]) > 24 || Math.abs(d[j+3]-original[3]) > 24) return;
    queue[tail++] = n;
  };
  add(start);
  while (head < tail) {
    const n = queue[head++], j = n * 4, col = n % w;
    const oldA = d[j + 3] / 255, outA = alpha + oldA * (1 - alpha);
    for (let i = 0; i < 3; i++) d[j + i] = (rgb[i] * alpha + d[j + i] * oldA * (1 - alpha)) / outA;
    d[j + 3] = outA * 255;
    if (col > 0) add(n - 1); if (col < w - 1) add(n + 1);
    if (n >= w) add(n - w); if (n < w * (h - 1)) add(n + w);
  }
  c.putImageData(image, 0, 0);
}
canvas.addEventListener('pointerdown', e => {
  if (!paintReady || gesture || e.button !== 0) return;
  const layer = paintLayers[activeLayer], p = point(e);
  if (paintTool === 'picker') {
    const pixel = ctx.getImageData(Math.max(0, Math.min(canvas.width - 1, Math.floor(p.x))), Math.max(0, Math.min(canvas.height - 1, Math.floor(p.y))), 1, 1).data;
    $('paintColor').value = '#' + Array.from(pixel.slice(0, 3), n => n.toString(16).padStart(2, '0')).join('');
    selectTool('brush'); return;
  }
  if (!layer.visible || layer.opacity === 0) return toast('Show the selected layer before painting.');
  if (paintTool === 'text' && !$('paintText').value.trim()) return toast('Enter text in Paint settings first.');
  e.preventDefault(); rememberPaint();
  if (paintTool === 'fill') { floodFill(layer.canvas, p); renderPaint(); return; }
  if (paintTool === 'text') {
    const c = layer.canvas.getContext('2d'); c.save(); c.globalAlpha = Number($('paintOpacity').value) / 100;
    c.fillStyle = $('paintColor').value; c.font = '600 ' + Math.max(12, Number($('brushSize').value) * 2) + 'px sans-serif';
    c.fillText($('paintText').value, p.x, p.y); c.restore(); renderPaint(); return;
  }
  gesture = { id: e.pointerId, start: p, last: p, tool: paintTool, preview: null };
  canvas.setPointerCapture(e.pointerId);
  if (['brush','pencil','eraser'].includes(paintTool)) { brushSegment(layer.canvas, p, p); renderPaint(); }
});
canvas.addEventListener('pointermove', e => {
  if (!gesture || gesture.id !== e.pointerId) return;
  const p = point(e), layer = paintLayers[activeLayer];
  if (['brush','pencil','eraser'].includes(gesture.tool)) {
    brushSegment(layer.canvas, gesture.last, p); gesture.last = p; renderPaint();
  } else {
    gesture.preview = copySurface(layer.canvas); drawShape(gesture.preview, gesture.start, p); renderPaint(gesture.preview);
  }
});
function endPaint(e) {
  if (!gesture || gesture.id !== e.pointerId) return;
  if (['line','rect','ellipse'].includes(gesture.tool)) drawShape(paintLayers[activeLayer].canvas, gesture.start, point(e));
  gesture = null; renderPaint();
}
canvas.addEventListener('pointerup', endPaint);
canvas.addEventListener('pointercancel', e => { if (gesture) { gesture = null; renderPaint(); } });
function fitCanvas() {
  const area = canvas.parentElement, zoom = Number($('zoom').value) / 100;
  const scale = Math.min((area.clientWidth - 44) / canvas.width, (area.clientHeight - 44) / canvas.height, 1);
  if (scale <= 0) return;
  canvas.style.width = Math.round(canvas.width * scale * zoom) + 'px';
  canvas.style.height = Math.round(canvas.height * scale * zoom) + 'px';
}
$('zoom').oninput = () => { $('zoomVal').textContent = $('zoom').value + '%'; fitCanvas(); };
$('fitBtn').onclick = () => { $('zoom').value = 100; $('zoomVal').textContent = '100%'; fitCanvas(); };
new ResizeObserver(fitCanvas).observe(canvas.parentElement);
$('newCanvas').onclick = () => $('newDialog').showModal();
$('quickCanvas').onclick = () => $('newDialog').showModal();
$('newForm').onsubmit = run(async e => {
  e.preventDefault(); const [w,h] = $('canvasSize').value.split(',').map(Number), c = surface(w,h);
  const cc = c.getContext('2d'); cc.fillStyle = '#ffffff'; cc.fillRect(0, 0, w, h);
  $('newDialog').close(); await openEditor({ image: c.toDataURL('image/png'), title: 'Untitled canvas', prompt: '' });
  fitCanvas();
});
document.addEventListener('keydown', e => {
  if (!$('editorDialog').open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('undoBtn').click(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tools = { b:'brush', p:'pencil', e:'eraser', g:'fill', i:'picker', t:'text' };
  if (tools[e.key.toLowerCase()]) selectTool(tools[e.key.toLowerCase()]);
});
