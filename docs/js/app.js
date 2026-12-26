// Az alkalmazás vezérlése: kezdőlap, élő kamera-útmutató, feldolgozás, eredmény.
import { project, camCenter } from './geom.js';
import { toGLB, toOBJ, toSTL, toPLY } from './export.js';
import { showModel } from './viewer.js';
import { makeDemoFiles } from './demo.js';

const $ = s => document.querySelector(s);
const VIEWS = ['home', 'cap', 'proc', 'res'];
const show = v => { for (const x of VIEWS) $('#' + x).classList.toggle('hidden', x !== v); window.scrollTo(0, 0); };
let toastT; const toast = (m, ms = 3500) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); };

// ---------- napló és debug ----------
let LAST_LOG = '';
const diagText = diag => !diag ? '' : diag.map(d =>
  `#${d.index + 1}: ${d.status} · ${d.markers} jelölő · élesség ${d.sharp}${d.rms != null ? ' · illesztési hiba ' + d.rms + ' px' : ''}${d.fgFrac != null ? ' · körvonal ' + Math.round(d.fgFrac * 100) + '%' : ''}${d.reason ? ' · ' + d.reason : ''}`).join('\n');
function setLog(text) {
  LAST_LOG = text || '';
  for (const id of ['#btnLogCopy', '#btnLogDl']) { const b = $(id); if (b) b.classList.toggle('hidden', !LAST_LOG); }
}
function renderDebug(host, previews) {
  if (!host) return;
  host.innerHTML = '';
  if (!previews || !previews.length) { host.innerHTML = '<p class="muted">Nincs ellenőrző kép (egyetlen körvonal sem készült el).</p>'; return; }
  const grid = document.createElement('div'); grid.className = 'debugGrid';
  for (const pv of previews) {
    const fig = document.createElement('figure'), img = document.createElement('img'), cap = document.createElement('figcaption');
    img.src = URL.createObjectURL(pv.blob); img.alt = pv.label || ''; cap.textContent = pv.label || '';
    fig.append(img, cap); grid.appendChild(fig);
  }
  host.appendChild(grid);
}
const copyLog = async () => { try { await navigator.clipboard.writeText(LAST_LOG); toast('Napló a vágólapra másolva.'); } catch (e) { toast('A másolás nem sikerült, használd a letöltést.'); } };
const dlLog = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([LAST_LOG], { type: 'text/plain' })); a.download = 'szkenner-naplo.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };

// ---------- beállítások ----------
const DEF = { size: 'mid', height: 60, quality: 'norm', printMm: 100 };
const SIZE_R = { small: 35, mid: 42, long: 55 };
const QUAL = { fast: { grid: 96, maxSide: 1024 }, norm: { grid: 112, maxSide: 1280 }, fine: { grid: 144, maxSide: 1600 } }; // A54-re hangolva: memóriakímélő alap
let SET = { ...DEF };
try { SET = { ...DEF, ...JSON.parse(localStorage.getItem('scan3d.set') || '{}') }; } catch (e) { /* nem kritikus */ }
// v2.2: a korábbról mentett túl kicsi magasság (pl. 15 mm) levágta a tárgy tetejét,
// és csak morzsa-modell maradt. Az ilyen mentett értéket visszaállítjuk az alapra.
if (!(+SET.height >= 30)) { SET.height = DEF.height; try { localStorage.setItem('scan3d.set', JSON.stringify(SET)); } catch (e) { /* */ } }
const bindSet = (id, key, num) => {
  const el = $(id); el.value = SET[key];
  el.addEventListener('change', () => { SET[key] = num ? +el.value : el.value; try { localStorage.setItem('scan3d.set', JSON.stringify(SET)); } catch (e) { /* */ } });
};
bindSet('#setSize', 'size'); bindSet('#setHeight', 'height', true); bindSet('#setQuality', 'quality'); bindSet('#setPrint', 'printMm', true);
const pipeOpts = () => ({ roiR: SIZE_R[SET.size] || 42, roiH: Math.max(10, +SET.height || 60), grid: QUAL[SET.quality].grid, maxSide: QUAL[SET.quality].maxSide, markerScale: Math.min(1.2, Math.max(0.8, (+SET.printMm || 100) / 100)) });

// ---------- háttérszál ----------
let worker = null, ready = false, liveBusy = false;
const S = { shots: [], cells: new Set(), live: false, prev: null, stream: null, lastAuto: 0, id: 0, last: null, goodStreak: 0, mode: 'tray' };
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
    showError(m);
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
  S.shots = []; S.cells = new Set(); S.prev = null; S.last = null; S.live = true; S.goodStreak = 0;
  S.mode = (document.querySelector('input[name=mode]:checked') || {}).value || 'tray';
  buildSegs(); shotMsg(S.mode === 'tray' ? 'Forgasd lassan a tálcát a lappal és a tárggyal együtt. A telefon maradjon mozdulatlan.' : 'Járd körbe lassan a tárgyat. A lap és a tárgy ne mozduljon.', false, 6000);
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
    const k = 800 / Math.max(v.videoWidth, v.videoHeight);
    try {
      const bmp = await createImageBitmap(v, { resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k), resizeQuality: 'low' });
      worker.postMessage({ type: 'live', id: ++S.id, bitmap: bmp, fGuess: FGUESS, scale: pipeOpts().markerScale }, [bmp]);
    } catch (err) { liveBusy = false; }
  }
  setTimeout(liveTick, 160);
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
    const moveWord = S.mode === 'tray' ? 'Forgasd tovább a tálcát' : 'Menj tovább a tárgy körül';
    if (!ok) { st = 'warn'; hint = `Kevés jelölő látszik élesen (${n} db) – közelebb, jobb fényben, a lap nagyobb része legyen a képen.`; frac = 0.45; S.goodStreak = 0; }
    else if (dist > 520) { st = 'warn'; hint = 'Menj közelebb a tárgyhoz (kb. 20–40 cm).'; frac = 0.55; S.goodStreak = 0; }
    else if (dist < 130) { st = 'warn'; hint = 'Menj kicsit távolabb.'; frac = 0.55; S.goodStreak = 0; }
    else if (el < 10) { st = 'warn'; hint = S.mode === 'tray' ? 'Emeld magasabbra a telefont, nézzen jobban felülről a lapra.' : 'Emeld följebb a telefont, nézzen jobban felülről a lapra.'; frac = 0.55; S.goodStreak = 0; }
    else if (!still) { st = 'warn'; hint = 'Lassan… tartsd egy pillanatra nyugodtan.'; frac = 0.7; S.goodStreak = 0; }
    else if (S.cells.has(key)) {
      st = 'ok'; frac = 1; S.goodStreak = 0;
      const next = nextEmpty(cell.azi, cell.band);
      if (filledAz() >= SECT - 1 && S.cells.size < 20) hint = 'Körbeértél ebben a magasságban. Most ' + (cell.band < 2 ? 'emeld magasabbra a telefont' : 'ereszd alacsonyabbra a telefont') + ', és forgasd körbe újra.';
      else if (next) hint = `Ez az irány megvan (${S.cells.size} fotó). ${moveWord} ${next.dir} kb. ${next.deg}°-ot a következő üres sávig.`;
      else hint = 'Minden irány megvan. Nyomd meg a Kész gombot.';
    }
    else {
      st = 'ok'; frac = 1; S.goodStreak++;
      hint = S.goodStreak < 2 ? 'Jó helyzet, tartsd így…' : 'Jó! Fotózok…';
      if (S.goodStreak >= 2 && Date.now() - S.lastAuto > 900 && S.shots.length < 80) { S.lastAuto = Date.now(); S.goodStreak = 0; shoot(key, m); }
    }
  } else if (n > 0) { st = 'warn'; hint = 'Kevés jelölő látszik – a lap nagyobb része legyen a képen.'; frac = 0.35; S.prev = null; }
  else S.prev = null;
  S.last = { n, st, sharp: m.sharp, cell }; drawSegs(cell);
  const tf = $('#trackFill'); tf.style.height = Math.round(frac * 100) + '%'; tf.style.background = st === 'ok' ? 'var(--ok)' : st === 'warn' ? 'var(--warn)' : 'var(--bad)';
  $('#hint').textContent = hint;
  drawRing(cell);
}
const filledAz = () => { const s = new Set(); for (const k of S.cells) s.add(k.split(':')[0]); return s.size; };
// legközelebbi üres irány az aktuális magassági sávban, relatív fokban (nem nyers azimut)
function nextEmpty(azi, band) {
  for (let d = 1; d < SECT; d++) {
    if (!S.cells.has(((azi + d) % SECT) + ':' + band)) return { deg: d * 30, dir: 'jobbra ➜' };
    if (!S.cells.has(((azi - d + SECT) % SECT) + ':' + band)) return { deg: d * 30, dir: '⬅ balra' };
  }
  return null;
}
function buildSegs() { const h = $('#segs'); h.innerHTML = ''; for (let i = 0; i < SECT; i++) h.appendChild(document.createElement('i')); }
function drawSegs(cell) {
  const h = $('#segs'); if (!h.children.length) buildSegs();
  for (let i = 0; i < SECT; i++) {
    const done = [0, 1, 2].some(b => S.cells.has(i + ':' + b));
    h.children[i].className = cell && cell.azi === i ? 'cur' : done ? 'done' : '';
  }
}
let shotMsgT;
function shotMsg(text, bad, ms = 3500) {
  const e = $('#shotMsg'); e.textContent = text; e.classList.toggle('bad', !!bad); e.classList.remove('hidden');
  clearTimeout(shotMsgT); shotMsgT = setTimeout(() => e.classList.add('hidden'), ms);
}
const sharpLabel = v => v == null ? '' : v < 2.2 ? 'homályosnak tűnik' : v < 4 ? 'közepesen éles' : 'éles';
function updateCount() {
  $('#count').textContent = `${S.shots.length} fotó · ${filledAz()}/${SECT} irány`;
  $('#capDone').disabled = S.shots.length < 8; $('#capDone').textContent = S.shots.length < 8 ? `✓ Kész (min. 8)` : '✓ Kész';
}
async function shoot(key, liveInfo) {
  const v = $('#vid'); if (!v.videoWidth) return;
  const info = liveInfo || (S.last ? { dets: { length: S.last.n }, sharp: S.last.sharp } : null);
  const n = info && info.dets ? info.dets.length : 0;
  if (!key && n < 6) { shotMsg(`✕ Nem mentettem: csak ${n} jelölő látszik (legalább 6 kell). A lap nagyobb része legyen a képen, élesen.`, true, 5000); return; }
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) { shotMsg('✕ A fotó mentése nem sikerült, próbáld újra.', true); return; }
  S.shots.push(blob); if (key) S.cells.add(key);
  const f = $('#flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 60);
  if (navigator.vibrate) navigator.vibrate(25);
  shotMsg(`✓ ${S.shots.length}. fotó elfogadva · ${n} jelölő · ${sharpLabel(info && info.sharp)}`, false);
  updateCount(); drawSegs(S.last && S.last.cell);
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
let procWatch = null;
function startProcessing(files, optsOverride) {
  if (!ready) { toast('A motor még töltődik, várj egy kicsit…'); return; }
  S.t0 = Date.now(); show('proc'); $('#procFill').style.width = '0%'; $('#procTitle').textContent = 'Feldolgozás…';
  $('#procText').textContent = `${files.length} kép`; $('#procCancel').textContent = 'Mégse';
  $('#procDebug').innerHTML = ''; setLog('');
  clearTimeout(procWatch);
  procWatch = setTimeout(() => { $('#procText').textContent += ' — Régóta nincs előrelépés. Ha még 1 percig így marad, nyomd meg a Mégse gombot, és próbáld kevesebb képpel vagy Gyors minőséggel.'; }, 90000);
  worker.postMessage({ type: 'process', files, opts: { ...pipeOpts(), ...(optsOverride || {}) } });
}
function onProgress(tag, frac) {
  const st = STAGES[tag]; if (!st) return;
  clearTimeout(procWatch);
  procWatch = setTimeout(() => { $('#procText').textContent += ' — Régóta nincs előrelépés. Ha még 1 percig így marad, nyomd meg a Mégse gombot, és próbáld kevesebb képpel vagy Gyors minőséggel.'; }, 90000);
  $('#procFill').style.width = Math.round((st[1] + st[2] * frac) * 100) + '%';
  $('#procText').textContent = `${st[0]}… ${Math.round(frac * 100)}%`;
}
function showError(m) {
  const msg = typeof m === 'string' ? m : m.message;
  show('proc'); $('#procTitle').textContent = 'Nem sikerült 😕'; $('#procFill').style.width = '0%';
  $('#procText').textContent = msg; $('#procCancel').textContent = 'Vissza a kezdőlapra';
  const parts = ['HIBA: ' + msg];
  if (m && m.diag) parts.push('Képenkénti visszajelzés:\n' + diagText(m.diag));
  if (m && m.log) parts.push('Technikai napló:\n' + m.log.join('\n'));
  setLog(parts.join('\n\n'));
  const host = $('#procDebug'); host.innerHTML = '';
  if (m && m.diag) {
    const bad = m.diag.filter(d => d.status === 'elutasítva');
    const p = document.createElement('p'); p.className = 'muted';
    p.textContent = `${m.diag.length - bad.length}/${m.diag.length} kép volt használható.` + (bad.length ? ' Leggyakoribb ok: ' + bad[0].reason + '.' : '');
    host.appendChild(p);
  }
  if (m && m.previews && m.previews.length) {
    const h = document.createElement('h3'); h.textContent = 'Ellenőrző képek (piros = talált körvonal)'; host.appendChild(h);
    const d = document.createElement('div'); host.appendChild(d); renderDebug(d, m.previews);
  }
}
$('#procCancel').onclick = () => { if ($('#procTitle').textContent.startsWith('Feldolgozás')) startWorker(); show('home'); };

// ---------- eredmény ----------
let viewer = null, MESH = null;
function onDone(m) {
  clearTimeout(procWatch);
  MESH = m.mesh; show('res');
  if (!m.mesh || !m.mesh.indices || !m.mesh.indices.length) {
    showError({ message: 'A feldolgozás üres modellt adott. Nézd meg lent az ellenőrző képeket: ha a piros körvonal nem a tárgyon van, más színű/fényű tárgy kell, vagy állítsd be a tárgy méretét a beállításokban.',
      diag: m.report && m.report.diag, log: m.report && m.report.log, previews: m.previews });
    return;
  }
  if (viewer) viewer.dispose();
  try { viewer = showModel($('#gl'), m.mesh); }
  catch (err) {
    viewer = null;
    $('#gl').innerHTML = '<p style="padding:16px">A 3D néző nem indult el ezen a készüléken (' + err.message + '), de a modell elkészült: lent le tudod tölteni GLB/STL formátumban.</p>';
  }
  const st = m.stats, sz = st.size_mm.map(x => x.toFixed(1)), r = m.report;
  $('#resInfo').innerHTML = `<div class="kv"><span>Méret: ${sz[0]} × ${sz[1]} × ${sz[2]} mm</span><span>Térfogat: ${(st.volume_mm3 / 1000).toFixed(1)} cm³</span><span>${st.triangles} háromszög</span><span>${r.views}/${r.framesTotal} kép használva</span><span>${((Date.now() - S.t0) / 1000).toFixed(0)} s</span></div>`;
  const w = [...(r.warnings || [])];
  if (Math.min(...st.size_mm) < 5) w.push(`A modell nagyon lapos lett (${sz.join(' × ')} mm). Ha a tárgy magasabb ennél, a beállított magasság kevés volt – állítsd nagyobbra, és szkenneld újra.`);
  if (r.coverage < 0.75) w.push(`A tárgy körül csak a körív ${Math.round(r.coverage * 100)}%-áról van kép – az üres oldalak torzak lehetnek. Készíts képeket minden irányból.`);
  if (r.views < 15) w.push('Kevés kép dolgozott a modellen – több kép pontosabb formát ad.');
  if (m.dropped > 0) w.push(`${m.dropped} kép kimaradt (más tájolás/méret vagy olvashatatlan).`);
  w.push('A mélyedéseket és lyukakat ez a módszer kitölti, az alja lapos.');
  $('#resWarn').innerHTML = w.map(t => `<p class="warn">⚠ ${t}</p>`).join('');
  const logText = `beállítások: méret ${SET.size} (sugár ${r.opts ? r.opts.roiR : '?'} mm), magasság ${SET.height} mm, minőség ${SET.quality}, nyomtatott vonal ${SET.printMm} mm, kép ${r.imgW || '?'}x${r.imgH || '?'}` +
    (r.opts && (r.opts.usedRoiH !== r.opts.roiH || r.opts.usedRoiR !== r.opts.roiR) ? `, használt térfogat: sugár ${r.opts.usedRoiR} mm, magasság ${r.opts.usedRoiH} mm (${r.opts.attempts} próbálkozás)` : '') + '\n' +
    `fókusz ${r.f.toFixed(0)} px (látószög ${r.hfov.toFixed(0)}°), kalibrációs hiba ${r.rms == null ? '-' : r.rms.toFixed(2)} px\n`
    + 'Képenkénti visszajelzés:\n' + diagText(r.diag) + '\n\nTechnikai napló:\n' + r.log.join('\n');
  $('#resLog').textContent = logText; setLog(logText);
  renderDebug($('#resDebug'), m.previews);
  setTog('#tColor', true); setTog('#tWire', false); setTog('#tSpin', true);
}
const tog = { '#tColor': true, '#tWire': false, '#tSpin': true };
function setTog(id, on) { tog[id] = on; $(id).classList.toggle('ghost', !on); }
$('#tColor').onclick = () => { setTog('#tColor', !tog['#tColor']); viewer && viewer.setColor(tog['#tColor']); };
$('#tWire').onclick = () => { setTog('#tWire', !tog['#tWire']); viewer && viewer.setWire(tog['#tWire']); };
$('#tSpin').onclick = () => { setTog('#tSpin', !tog['#tSpin']); viewer && viewer.setSpin(tog['#tSpin']); };
$('#tReset').onclick = () => { viewer && viewer.resetView && viewer.resetView(); };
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
$('#btnDemo').onclick = async () => {
  if (!ready) { toast('A motor még töltődik, várj egy kicsit…'); return; }
  const b = $('#btnDemo'); b.disabled = true; b.textContent = '🧪 Demó képek rajzolása…';
  try {
    const files = await makeDemoFiles((i, n) => { b.textContent = `🧪 Demó képek rajzolása… ${i}/${n}`; });
    toast('Demó: 18 rajzolt kép, feldolgozás indul.');
    startProcessing(files, { roiR: 55, roiH: 60, grid: 96, maxSide: 960 });
  } catch (err) { toast('A demó nem indult: ' + err.message, 7000); }
  b.disabled = false; b.textContent = '🧪 Demó kipróbálása kamera és lap nélkül';
};
for (const id of ['#btnLogCopy', '#btnLogCopy2']) { const b = $(id); if (b) b.onclick = copyLog; }
for (const id of ['#btnLogDl', '#btnLogDl2']) { const b = $(id); if (b) b.onclick = dlLog; }
$('#btnPick').onclick = () => $('#pick').click();
$('#pick').onchange = e => {
  let files = Array.from(e.target.files || []).filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); e.target.value = '';
  if (files.length < 8) { toast('Legalább 8 fotó kell (ajánlott 25–40), különböző irányokból.', 6000); return; }
  if (files.length > 70) { const k = files.length / 70; files = Array.from({ length: 70 }, (_, i) => files[Math.floor(i * k)]); toast('Sok a kép, egyenletesen kiválasztottam 70-et.'); }
  startProcessing(files);
};
$('#capCancel').onclick = () => { stopCapture(); show('home'); };
$('#capShot').onclick = () => shoot(null, null);
$('#capDone').onclick = () => { const shots = S.shots.slice(); stopCapture(); startProcessing(shots); };
document.addEventListener('visibilitychange', () => { if (document.hidden && S.live) { /* a böngésző úgyis leállítja a kamerát */ } });

startWorker();
window.__scan = { S, startWorker, startProcessing }; // teszteléshez
