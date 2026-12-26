// Háttérszál: OpenCV.js + a teljes feldolgozás, hogy a telefon felülete közben ne fagyjon le.
'use strict';
importScripts('../vendor/opencv.js');

let cv = null, MP = null, MS = null, MR = null, det = null, board = null, refImg = null;
const post = (m) => self.postMessage(m);

async function init({ boardUrl, refUrl }) {
  let c = self.cv;
  if (c instanceof Promise || (c && typeof c.then === 'function')) c = await c;
  else if (!c.Mat) await new Promise(r => { c.onRuntimeInitialized = r; });
  cv = c;
  const [bj, rb] = await Promise.all([fetch(boardUrl).then(r => r.json()), fetch(refUrl).then(r => r.arrayBuffer())]);
  board = bj;
  MP = await import('./pipeline.js');
  MS = await import('./pose.js');
  MR = await import('./reference.js');
  refImg = MR.parsePGM(rb);
  det = new MS.MarkerDetector(cv, board);
  post({ type: 'ready' });
}

// Élő kép elemzése (a kamera-útmutatóhoz): markerek + durva póz + élesség-becslés.
function live({ id, bitmap, fGuess, scale }) {
  const W = bitmap.width, H = bitmap.height;
  const oc = new OffscreenCanvas(W, H), g = oc.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0); bitmap.close();
  const rgba = new cv.Mat(H, W, cv.CV_8UC4); rgba.data.set(g.getImageData(0, 0, W, H).data);
  const gray = new cv.Mat(); cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const dets = det.detect(gray);
  let grad = 0, gn = 0; const gd = gray.data;
  for (let y = 4; y < H - 4; y += 3) for (let x = 4; x < W - 5; x += 3) { grad += Math.abs(gd[y * W + x + 1] - gd[y * W + x]); gn++; }
  const sharp = gn ? grad / gn : 0;
  rgba.delete(); gray.delete();
  let pose = null;
  if (dets.length >= 6) {
    const p = MS.solvePose(cv, det.layout, dets, { f: fGuess * Math.max(W, H), cx: W / 2, cy: H / 2 }, scale || 1);
    if (p) pose = { R: p.R, t: p.t, rms: p.rms };
  }
  post({ type: 'live', id, W, H, dets, pose, sharp: +sharp.toFixed(2) });
}

async function bitmapOf(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { return await createImageBitmap(file); }
}

// Debug előnézetek: az eredeti kép kicsinyítve, pirossal a talált körvonal (maszk).
async function makePreviews(views, getImage, diag) {
  const out = [];
  const list = (views || []).slice(0, 24);
  for (const v of list) {
    try {
      const img = await getImage(v.index);
      const pw = 320, ph = Math.max(1, Math.round(pw * img.height / img.width));
      const oc = new OffscreenCanvas(pw, ph), g = oc.getContext('2d', { willReadFrequently: true });
      const src = new OffscreenCanvas(img.width, img.height);
      src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      g.drawImage(src, 0, 0, pw, ph);
      const d = g.getImageData(0, 0, pw, ph), c = v.crop;
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        const ix = x / pw * img.width, iy = y / ph * img.height;
        const cx = Math.round((ix - c.x0) * c.s), cy = Math.round((iy - c.y0) * c.s);
        if (cx >= 0 && cy >= 0 && cx < c.cw && cy < c.ch && c.mask[cy * c.cw + cx]) {
          const o = (y * pw + x) * 4;
          d.data[o] = Math.min(255, d.data[o] * 0.35 + 230); d.data[o + 1] *= 0.35; d.data[o + 2] *= 0.35;
        }
      }
      g.putImageData(d, 0, 0);
      const blob = await oc.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      const dg = diag && diag[v.index];
      out.push({ index: v.index, blob, label: `#${v.index + 1} · ${dg ? dg.markers + ' jelölő' : ''}${c.fgFrac != null ? ' · körvonal ' + Math.round(c.fgFrac * 100) + '%' : ''}` });
    } catch (e) { /* előnézet nélkül is megy tovább */ }
  }
  return out;
}

// Teljes feldolgozás a kiválasztott / felvett képekből.
async function processJob({ files, opts }) {
  const prog = (tag, frac) => post({ type: 'progress', tag, frac });
  const dims = [];
  for (let i = 0; i < files.length; i++) {
    try { const b = await bitmapOf(files[i]); dims.push([b.width, b.height]); b.close(); } catch (e) { dims.push(null); }
    prog('prep', (i + 1) / files.length);
  }
  const ok = dims.map((d, i) => d ? i : -1).filter(i => i >= 0);
  if (ok.length < 8) throw new Error(`Csak ${ok.length} olvasható kép van (legalább 8 kell). HEIC képeket a böngésző nem mindig tud megnyitni – készíts JPG-t, vagy használd az élő felvételt.`);
  const land = ok.filter(i => dims[i][0] >= dims[i][1]).length >= ok.length / 2;
  const first = ok.find(i => (dims[i][0] >= dims[i][1]) === land);
  const asp0 = dims[first][0] / dims[first][1];
  const kept = ok.filter(i => {
    const a = dims[i][0] / dims[i][1], ar = (dims[i][0] >= dims[i][1]) === land ? a : 1 / a;
    return Math.abs(ar / asp0 - 1) < 0.06;
  });
  const dropped = files.length - kept.length;
  const sc = Math.min(1, (opts.maxSide || 1280) / Math.max(dims[first][0], dims[first][1]));
  const W = Math.round(dims[first][0] * sc), H = Math.round(dims[first][1] * sc);
  const oc = new OffscreenCanvas(W, H), g = oc.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const getImage = async (i) => {
    const b = await bitmapOf(files[kept[i]]);
    g.save(); g.clearRect(0, 0, W, H);
    if ((b.width >= b.height) !== land) {
      g.translate(W / 2, H / 2); g.rotate(Math.PI / 2); g.drawImage(b, -H / 2, -W / 2, H, W);
    } else g.drawImage(b, 0, 0, W, H);
    g.restore(); b.close();
    const d = g.getImageData(0, 0, W, H);
    return { data: d.data, width: W, height: H };
  };
  let res;
  try {
    res = await MP.runPipeline({ cv, board, count: kept.length, getImage, opts: { ...opts, ref: refImg }, onProgress: prog });
  } catch (err) {
    err.previews = await makePreviews(err.debugViews, getImage, err.diag);
    err.dropped = dropped;
    throw err;
  }
  const { mesh, stats, report } = res;
  const previews = await makePreviews(res.debugViews, getImage, report.diag);
  post({
    type: 'done', dropped, size: [W, H], stats, previews,
    report: { f: report.f, hfov: report.hfov, rms: report.calib ? report.calib.rms : null, framesTotal: report.framesTotal, framesPosed: report.framesPosed, views: report.views, coverage: report.coverage, log: report.log, diag: report.diag, warnings: report.warnings || [], carve: report.carve || null, opts: report.opts || null, imgW: report.imgW || W, imgH: report.imgH || H },
    mesh: { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, colors: mesh.colors },
  });
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') await init(m);
    else if (m.type === 'live') live(m);
    else if (m.type === 'process') await processJob(m);
  } catch (err) {
    post({ type: 'error', where: m.type, message: String(err && err.message || err),
      log: err && err.log || null, diag: err && err.diag || null,
      previews: err && err.previews || [], dropped: err && err.dropped || 0 });
  }
};
