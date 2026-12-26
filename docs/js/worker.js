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

// Élő kép elemzése (a kamera-útmutatóhoz): markerek + durva póz.
function live({ id, bitmap, fGuess, scale }) {
  const W = bitmap.width, H = bitmap.height;
  const oc = new OffscreenCanvas(W, H), g = oc.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0); bitmap.close();
  const rgba = new cv.Mat(H, W, cv.CV_8UC4); rgba.data.set(g.getImageData(0, 0, W, H).data);
  const gray = new cv.Mat(); cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const dets = det.detect(gray); rgba.delete(); gray.delete();
  let pose = null;
  if (dets.length >= 6) {
    const p = MS.solvePose(cv, det.layout, dets, { f: fGuess * Math.max(W, H), cx: W / 2, cy: H / 2 }, scale || 1);
    if (p) pose = { R: p.R, t: p.t, rms: p.rms };
  }
  post({ type: 'live', id, W, H, dets, pose });
}

// Teljes feldolgozás a kiválasztott / felvett képekből.
async function processJob({ files, opts }) {
  const prog = (tag, frac) => post({ type: 'progress', tag, frac });
  // 1) méretek, egységes tájolás
  const dims = [];
  for (let i = 0; i < files.length; i++) {
    try { const b = await createImageBitmap(files[i]); dims.push([b.width, b.height]); b.close(); } catch (e) { dims.push(null); }
    prog('prep', (i + 1) / files.length);
  }
  const ok = dims.map((d, i) => d ? i : -1).filter(i => i >= 0);
  if (ok.length < 8) throw new Error('Kevés olvasható kép van (legalább 8 kell).');
  const land = ok.filter(i => dims[i][0] >= dims[i][1]).length >= ok.length / 2;
  const first = ok.find(i => (dims[i][0] >= dims[i][1]) === land);
  const asp0 = dims[first][0] / dims[first][1];
  const kept = ok.filter(i => (dims[i][0] >= dims[i][1]) === land && Math.abs(dims[i][0] / dims[i][1] / asp0 - 1) < 0.03);
  const dropped = files.length - kept.length;
  const sc = Math.min(1, (opts.maxSide || 1600) / Math.max(dims[first][0], dims[first][1]));
  const W = Math.round(dims[first][0] * sc), H = Math.round(dims[first][1] * sc);
  const oc = new OffscreenCanvas(W, H), g = oc.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const getImage = async (i) => {
    const b = await createImageBitmap(files[kept[i]]);
    g.drawImage(b, 0, 0, W, H); b.close();
    const d = g.getImageData(0, 0, W, H);
    return { data: d.data, width: W, height: H };
  };
  const res = await MP.runPipeline({ cv, board, count: kept.length, getImage, opts: { ...opts, ref: refImg }, onProgress: prog });
  const { mesh, stats, report } = res;
  post({
    type: 'done', dropped, size: [W, H], stats,
    report: { f: report.f, hfov: report.hfov, rms: report.calib ? report.calib.rms : null, framesTotal: report.framesTotal, framesPosed: report.framesPosed, views: report.views, coverage: report.coverage, log: report.log },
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
    post({ type: 'error', where: m.type, message: String(err && err.message || err) });
  }
};
