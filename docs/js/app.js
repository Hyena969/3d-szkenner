// Az alkalmazás vezérlése: kezdőlap, élő kamera-útmutató, feldolgozás, eredmény.
import { project, camCenter } from './geom.js';
import { toGLB, toOBJ, toSTL, toPLY } from './export.js';
import { showModel } from './viewer.js';

const $ = s => document.querySelector(s);
const VIEWS = ['home', 'cap', 'proc', 'res'];
const show = v => { for (const x of VIEWS) $('#' + x).classList.toggle('hidden', x !== v); window.scrollTo(0, 0); };
let toastT; const toast = (m, ms = 3500) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); };

// ---------- beállítások ----------
const DEF = { size: 'mid', height: 60, quality: 'norm', printMm: 100 };
const SIZE_R = { small: 35, mid: 42, long: 55 };
const QUAL = { fast: { grid: 96, maxSide: 1280 }, norm: { grid: 128, maxSide: 1600 }, fine: { grid: 176, maxSide: 1920 } };
let SET = { ...DEF };
try { SET = { ...DEF, ...JSON.parse(localStorage.getItem('scan3d.set') || '{}') }; } catch (e) { /* nem kritikus */ }
const bindSet = (id, key, num) => {
  const el = $(id); el.value = SET[key];
  el.addEventListener('change', () => { SET[key] = num ? +el.value : el.value; try { localStorage.setItem('scan3d.set', JSON.stringify(SET)); } catch (e) { /* */ } });
};
bindSet('#setSize', 'size'); bindSet('#setHeight', 'height', true); bindSet('#setQuality', 'quality'); bindSet('#setPrint', 'printMm', true);
const pipeOpts = () => ({ roiR: SIZE_R[SET.size] || 42, roiH: Math.max(10, +SET.height || 60), grid: QUAL[SET.quality].grid, maxSide: QUAL[SET.quality].maxSide, markerScale: Math.min(1.2, Math.max(0.8, (+SET.printMm || 100) / 100)) });

// ---------- háttérszál ----------
let worker = null, ready = false, liveBusy = false;
const S = { shots: [], cells: new Set(), live: false, prev: null, stream: null, lastAuto: 0, id: 0, last: null };
const setEngine = (cls, txt) => { const e = $('#engine'); e.className = 'chip ' + cls; e.textContent = txt; };
function startWorker() {
  if (worker) worker.terminate();
  ready = false; liveBusy = false; setEngine('', 'motor betöltése…');
  worker = new Worker('js/worker.js');
  worker.onmessage = onMsg;
  worker.onerror = e => { setEngine('err', 'motor hiba'); console.error(e); toast('Motor hiba: ' + (e.message || 'ismeretlen')); };
  worker.postMessage({ type: 'init', boardUrl: new URL('board.json', location.href).href, refUrl: new URL('board_ref.pgm', location.href).href });
}
function onMsg(e) {
  const m = e.data;
  if (m.type === 'ready') { ready = true; setEngine('ok', 'motor kész'); }
  else if (m.type === 'live') onLive(m);
  else if (m.type === 'progress') onProgress(m.tag, m.frac);
  else if (m.type === 'done') onDone(m);
  else if (m.type === 'error') {
    if (m.where === 'live') { liveBusy = false; return; }
    if (m.where === 'init') { setEngine('err', 'motor hiba'); toast('Nem sikerült betölteni a motort: ' + m.message, 8000); return; }
    showError(m.message);
  }
}

// ---------- felvétel ----------
const SECT = 12, BANDS = 3;
const bandOf = el => el < 30 ? 0 : el < 50 ? 1 : 2;
const FGUESS = 0.75; // durva fókusz-becslés az élő útmutatóhoz (a végső számításnál pontosan megméri)

async function startCapture() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Ez a böngésző nem engedi a kamerát (HTTPS kell). Használd a „Fotók kiválasztása” gombot.', 7000); return; }
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (err) { toast('Nem érem el a kamerát: ' + err.message + '. Engedélyezd a böngészőben, vagy használd a „Fotók kiválasztása” gombot.', 8000); return; }
  S.shots = []; S.cells = new Set(); S.prev = null; S.last = null; S.live = true;
  show('cap'); const v = $('#vid'); v.srcObject = S.stream; await v.play().catch(() => {});
  updateCount(); drawRing(null);
  liveTick();
}
function stopCapture() { S.live = false; if (S.stream) S.stream.getTracks().forEach(t => t.stop()); S.stream = null; $('#vid').srcObject = null; }

async function liveTick() {
  if (!S.live) return;
  const v = $('#vid');
  if (ready && !liveBusy && v.videoWidth > 0) {
    liveBusy = true;
    const k = 1000 / Math.max(v.videoWidth, v.videoHeight);
    try {
      const bmp = await createImageBitmap(v, { resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k), resizeQuality: 'low' });
      worker.postMessage({ type: 'live', id: ++S.id, bitmap: bmp, fGuess: FGUESS, scale: pipeOpts().markerScale }, [bmp]);
    } catch (err) { liveBusy = false; }
  }
  setTimeout(liveTick, 120);
}

function onLive(m) {
  liveBusy = false;
  if (!S.live) return;
  const ov = $('#ov'), v = $('#vid');
  // az overlay a videó látható területére illeszkedik (object-fit: contain)
  const wrap = $('#capWrap'), cw = wrap.clientWidth, ch = wrap.clientHeight, va = v.videoWidth / v.videoHeight;
  let dw = cw, dh = cw / va; if (dh > ch) { dh = ch; dw = ch * va; }
  ov.style.width = dw + 'px'; ov.style.height = dh + 'px'; ov.style.left = (cw - dw) / 2 + 'px'; ov.style.top = (ch - dh) / 2 + 'px';
  const dpr = Math.min(devicePixelRatio || 1, 2); ov.width = Math.round(dw * dpr); ov.height = Math.round(dh * dpr);
  const g = ov.getContext('2d'), s = ov.width / m.W; g.clearRect(0, 0, ov.width, ov.height);
  g.lineWidth = 2 * dpr; g.strokeStyle = 'rgba(80,255,120,.9)';
  for (const d of m.dets) { g.beginPath(); for (let k = 0; k < 4; k++) g[k ? 'lineTo' : 'moveTo'](d.pts[2 * k] * s, d.pts[2 * k + 1] * s); g.closePath(); g.stroke(); }

  const n = m.dets.length; let st = 'bad', hint = 'Nem látom a jelölőlapot – irányítsd rá a kamerát.', frac = Math.min(1, n / 20) * 0.4, cell = null;
  if (m.pose) {
    const K = { f: FGUESS * Math.max(m.W, m.H), cx: m.W / 2, cy: m.H / 2 };
    // célkör a lapon: ennyi a beolvasási terület
    g.setLineDash([8 * dpr, 6 * dpr]); g.strokeStyle = 'rgba(80,180,255,.95)'; g.beginPath();
    const R = pipeOpts().roiR; for (let i = 0; i <= 48; i++) { const a = i / 48 * 2 * Math.PI, q = project(m.pose, K, [R * Math.cos(a), R * Math.sin(a), 0]); g[i ? 'lineTo' : 'moveTo'](q[0] * s, q[1] * s); }
    g.stroke(); g.setLineDash([]);
    const c = camCenter(m.pose), dist = Math.hypot(c[0], c[1], c[2]), el = Math.asin(Math.max(-1, Math.min(1, c[2] / dist))) * 180 / Math.PI;
    const az = Math.atan2(c[1], c[0]), azi = Math.floor(((az + Math.PI) / (2 * Math.PI)) * SECT) % SECT;
    cell = { az, azi, band: bandOf(el), el, dist };
    // nyugalom: a markerek elmozdulása az előző elemzéshez képest
    let still = true, mv = 0;
    if (S.prev && S.prev.W === m.W) { let sum = 0, cnt = 0; const pm = new Map(S.prev.dets.map(d => [d.id, d])); for (const d of m.dets) { const p = pm.get(d.id); if (!p) continue; for (let k = 0; k < 8; k++) { sum += Math.abs(d.pts[k] - p.pts[k]); cnt++; } } if (cnt) { mv = sum / cnt; still = mv < 3.5; } }
    S.prev = m;
    const ok = n >= 8 && m.pose.rms < 8;
    const key = cell.azi + ':' + cell.band;
    if (!ok) { st = 'warn'; hint = 'Kevés jelölő látszik élesen – közelebb, jobb fényben.'; frac = 0.45; }
    else if (dist > 520) { st = 'warn'; hint = 'Menj közelebb a tárgyhoz (kb. 20–40 cm).'; frac = 0.55; }
    else if (dist < 130) { st = 'warn'; hint = 'Menj kicsit távolabb.'; frac = 0.55; }
    else if (el < 10) { st = 'warn'; hint = 'Emeld följebb a telefont (legalább ~15°-os szög).'; frac = 0.55; }
    else if (!still) { st = 'warn'; hint = 'Tartsd nyugodtan…'; frac = 0.7; }
    else if (S.cells.has(key)) { st = 'ok'; hint = filledAz() >= SECT - 1 && S.cells.size < 20 ? 'Körbeértél. Most menj magasabb/alacsonyabb szögbe, és járd körbe újra.' : 'Ez az irány megvan. Lépj tovább a tárgy körül ➜'; frac = 1; }
    else {
      st = 'ok'; hint = 'Jó! Fotózok…'; frac = 1;
      if (Date.now() - S.lastAuto > 700 && S.shots.length < 80) { S.lastAuto = Date.now(); shoot(key); }
    }
  } else if (n > 0) { st = 'warn'; hint = 'Kevés jelölő látszik – a lap nagyobb része legyen a képen.'; frac = 0.35; S.prev = null; }
  else S.prev = null;
  S.last = { n, st };
  const tf = $('#trackFill'); tf.style.height = Math.round(frac * 100) + '%'; tf.style.background = st === 'ok' ? 'var(--ok)' : st === 'warn' ? 'var(--warn)' : 'var(--bad)';
  $('#hint').textContent = hint;
  drawRing(cell);
}
const filledAz = () => { const s = new Set(); for (const k of S.cells) s.add(k.split(':')[0]); return s.size; };
function updateCount() {
  $('#count').textContent = `${S.shots.length} fotó · ${filledAz()}/${SECT} irány`;
  $('#capDone').disabled = S.shots.length < 8; $('#capDone').textContent = S.shots.length < 8 ? `✓ Kész (min. 8)` : '✓ Kész';
}
async function shoot(key) {
  const v = $('#vid'); if (!v.videoWidth) return;
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) return;
  S.shots.push(blob); if (key) S.cells.add(key);
  const f = $('#flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 60);
  if (navigator.vibrate) navigator.vibrate(25);
  updateCount();
}
function drawRing(cell) {
  const c = $('#ring'), g = c.getContext('2d'), W = c.width, C = W / 2;
  g.clearRect(0, 0, W, W); g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.arc(C, C, C - 2, 0, 7); g.fill();
  const r0 = [112, 82, 52], rw = 26; // külső gyűrű = alacsony szög
  for (let b = 0; b < BANDS; b++) for (let i = 0; i < SECT; i++) {
    const a0 = -Math.PI + i * 2 * Math.PI / SECT, a1 = a0 + 2 * Math.PI / SECT - 0.04;
    g.beginPath(); g.arc(C, C, r0[b], -a1, -a0); g.arc(C, C, r0[b] - rw, -a0, -a1, true); g.closePath();
    const done = S.cells.has(i + ':' + b), cur = cell && cell.azi === i && cell.band === b;
    g.fillStyle = cur ? '#60a5fa' : done ? '#22c55e' : 'rgba(255,255,255,.14)'; g.fill();
  }
  g.fillStyle = '#e8edf3'; g.fillRect(C - 12, C - 17, 24, 34); g.fillStyle = '#0f1318'; g.fillRect(C - 9, C - 14, 18, 28);
}

// ---------- feldolgozás ----------
const STAGES = { prep: ['Képek előkészítése', 0, .03], detect: ['Jelölők keresése a képeken', .03, .15], segment: ['Tárgy körvonalának kinyerése', .18, .45], refine: ['Körvonalak finomítása', .18, .45], carve: ['Térbeli forma faragása', .63, .3], color: ['Színezés', .93, .07] };
function startProcessing(files) {
  if (!ready) { toast('A motor még töltődik, várj egy kicsit…'); return; }
  S.t0 = Date.now(); show('proc'); $('#procFill').style.width = '0%'; $('#procTitle').textContent = 'Feldolgozás…'; $('#procText').textContent = `${files.length} kép`; $('#procCancel').textContent = 'Mégse';
  worker.postMessage({ type: 'process', files, opts: pipeOpts() });
}
function onProgress(tag, frac) {
  const st = STAGES[tag]; if (!st) return;
  $('#procFill').style.width = Math.round((st[1] + st[2] * frac) * 100) + '%';
  $('#procText').textContent = `${st[0]}… ${Math.round(frac * 100)}%`;
}
function showError(msg) {
  show('proc'); $('#procTitle').textContent = 'Nem sikerült 😕'; $('#procFill').style.width = '0%'; $('#procText').textContent = msg; $('#procCancel').textContent = 'Vissza';
}
$('#procCancel').onclick = () => { if ($('#procTitle').textContent.startsWith('Feldolgozás')) startWorker(); show('home'); };

// ---------- eredmény ----------
let viewer = null, MESH = null;
function onDone(m) {
  MESH = m.mesh; show('res'); if (viewer) viewer.dispose(); viewer = showModel($('#gl'), m.mesh);
  const st = m.stats, sz = st.size_mm.map(x => x.toFixed(1)), r = m.report;
  $('#resInfo').innerHTML = `<div class="kv"><span>Méret: ${sz[0]} × ${sz[1]} × ${sz[2]} mm</span><span>Térfogat: ${(st.volume_mm3 / 1000).toFixed(1)} cm³</span><span>${(st.triangles / 1000).toFixed(0)} e háromszög</span><span>${r.views}/${r.framesTotal} kép használva</span><span>${((Date.now() - S.t0) / 1000).toFixed(0)} s</span></div>`;
  const w = [];
  if (r.coverage < 0.75) w.push(`A tárgy körül csak a körív ${Math.round(r.coverage * 100)}%-áról van kép – az üres oldalak torzak lehetnek. Készíts képeket minden irányból.`);
  if (r.views < 15) w.push('Kevés kép dolgozott a modellen – több kép pontosabb formát ad.');
  if (m.dropped > 0) w.push(`${m.dropped} kép kimaradt (más tájolás/méret vagy olvashatatlan).`);
  w.push('A mélyedéseket és lyukakat ez a módszer kitölti, az alja lapos.');
  $('#resWarn').innerHTML = w.map(t => `<p class="warn">⚠ ${t}</p>`).join('');
  $('#resLog').textContent = `fókusz ${r.f.toFixed(0)} px (látószög ${r.hfov.toFixed(0)}°), kalibrációs hiba ${r.rms == null ? '-' : r.rms.toFixed(2)} px\n` + r.log.join('\n');
  setTog('#tColor', true); setTog('#tWire', false); setTog('#tSpin', true);
}
const tog = { '#tColor': true, '#tWire': false, '#tSpin': true };
function setTog(id, on) { tog[id] = on; $(id).classList.toggle('ghost', !on); }
$('#tColor').onclick = () => { setTog('#tColor', !tog['#tColor']); viewer && viewer.setColor(tog['#tColor']); };
$('#tWire').onclick = () => { setTog('#tWire', !tog['#tWire']); viewer && viewer.setWire(tog['#tWire']); };
$('#tSpin').onclick = () => { setTog('#tSpin', !tog['#tSpin']); viewer && viewer.setSpin(tog['#tSpin']); };
function fname(ext) { const d = new Date(), p = n => String(n).padStart(2, '0'); return `szkenner-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`; }
const MIME = { glb: 'model/gltf-binary', obj: 'text/plain', ply: 'application/octet-stream', stl: 'model/stl' };
function makeFile(ext) { const data = { glb: toGLB, obj: toOBJ, ply: toPLY, stl: toSTL }[ext](MESH); return new File([data], fname(ext), { type: MIME[ext] }); }
document.querySelectorAll('[data-exp]').forEach(b => b.onclick = () => {
  if (!MESH) return; const f = makeFile(b.dataset.exp), a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  toast('Mentve: ' + f.name);
});
try { if (navigator.canShare && navigator.canShare({ files: [new File([''], 'a.glb', { type: MIME.glb })] })) { const b = $('#btnShare'); b.hidden = false; b.onclick = () => navigator.share({ files: [makeFile('glb')], title: '3D modell' }).catch(() => {}); } } catch (e) { /* */ }
$('#btnAgain').onclick = () => { if (viewer) { viewer.dispose(); viewer = null; } MESH = null; show('home'); };

// ---------- bekötés ----------
$('#btnCam').onclick = startCapture;
$('#btnPick').onclick = () => $('#pick').click();
$('#pick').onchange = e => {
  let files = Array.from(e.target.files || []).filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name)); e.target.value = '';
  if (files.length < 8) { toast('Legalább 8 fotó kell (ajánlott 25–40), különböző irányokból.', 6000); return; }
  if (files.length > 70) { const k = files.length / 70; files = Array.from({ length: 70 }, (_, i) => files[Math.floor(i * k)]); toast('Sok a kép, egyenletesen kiválasztottam 70-et.'); }
  startProcessing(files);
};
$('#capCancel').onclick = () => { stopCapture(); show('home'); };
$('#capShot').onclick = () => shoot(null);
$('#capDone').onclick = () => { const shots = S.shots.slice(); stopCapture(); startProcessing(shots); };
document.addEventListener('visibilitychange', () => { if (document.hidden && S.live) { /* a böngésző úgyis leállítja a kamerát */ } });

startWorker();
window.__scan = { S, startWorker, startProcessing }; // teszteléshez
