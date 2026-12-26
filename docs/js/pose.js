// Marker-detektálás + kamerapóz (solvePnP) + fókusz önkalibráció. `cv` = OpenCV.js példány.
import { rodrigues, project } from './geom.js';

export class MarkerDetector {
  constructor(cv, board) {
    this.cv = cv; this.board = board;
    this.layout = new Map(board.markers.map(m => [m.id, m.corners]));
    const dict = cv.getPredefinedDictionary(cv[board.dictionary]);
    const params = new cv.aruco_DetectorParameters();
    try { params.cornerRefinementMethod = 1; } catch (e) { /* nem kritikus */ }
    this.det = new cv.aruco_ArucoDetector(dict, params, new cv.aruco_RefineParameters(10, 3, true));
  }
  // gray: cv.Mat (CV_8UC1). Visszaad: [{id, pts:[x0,y0,...,x3,y3]}], csak a lapon lévő id-k.
  detect(gray) {
    const cv = this.cv, corners = new cv.MatVector(), ids = new cv.Mat(), rej = new cv.MatVector();
    this.det.detectMarkers(gray, corners, ids, rej);
    const out = [];
    for (let i = 0; i < ids.rows * ids.cols; i++) {
      const id = ids.data32S[i];
      if (!this.layout.has(id)) continue;
      const c = corners.get(i);
      out.push({ id, pts: Array.from(c.data32F) });
      c.delete();
    }
    corners.delete(); ids.delete(); rej.delete();
    return out;
  }
}

export function rms(pose, K, layout, dets, scale = 1) {
  let s = 0, n = 0;
  for (const d of dets) {
    const c = layout.get(d.id);
    for (let k = 0; k < 4; k++) {
      const q = project(pose, K, [c[k][0] * scale, c[k][1] * scale, c[k][2] * scale]);
      const dx = q[0] - d.pts[2 * k], dy = q[1] - d.pts[2 * k + 1];
      s += dx * dx + dy * dy; n++;
    }
  }
  return Math.sqrt(s / Math.max(n, 1));
}

export function solvePose(cv, layout, dets, K, scale = 1) {
  if (dets.length < 4) return null;
  const obj = [], img = [];
  for (const d of dets) {
    const c = layout.get(d.id);
    for (let k = 0; k < 4; k++) { obj.push(c[k][0] * scale, c[k][1] * scale, c[k][2] * scale); img.push(d.pts[2 * k], d.pts[2 * k + 1]); }
  }
  const n = obj.length / 3;
  const objM = cv.matFromArray(n, 1, cv.CV_32FC3, obj), imgM = cv.matFromArray(n, 1, cv.CV_32FC2, img);
  const Km = cv.matFromArray(3, 3, cv.CV_64F, [K.f, 0, K.cx, 0, K.f, K.cy, 0, 0, 1]);
  const dist = cv.Mat.zeros(4, 1, cv.CV_64F), rvec = new cv.Mat(), tvec = new cv.Mat();
  let ok = false;
  try {
    ok = cv.solvePnP(objM, imgM, Km, dist, rvec, tvec, false, cv.SOLVEPNP_IPPE);
    if (ok) cv.solvePnP(objM, imgM, Km, dist, rvec, tvec, true, cv.SOLVEPNP_ITERATIVE);
  } catch (e) { ok = false; }
  let pose = null;
  if (ok) {
    const r = Array.from(rvec.data64F), t = Array.from(tvec.data64F);
    pose = { R: rodrigues(r), t, rvec: r };
    if (!(t[2] > 0)) pose = null; // a lap a kamera mögött: hibás megoldás
    else pose.rms = rms(pose, K, layout, dets, scale);
  }
  objM.delete(); imgM.delete(); Km.delete(); dist.delete(); rvec.delete(); tvec.delete();
  return pose;
}

// Fókusztávolság (px) becslése: a lap-marker visszavetítési hibáját minimalizáljuk f szerint.
export function calibrateFocal(cv, layout, framesDets, W, H, scale = 1) {
  const use = framesDets.filter(d => d.length >= 6);
  const step = Math.max(1, Math.floor(use.length / 24));
  const sel = use.filter((_, i) => i % step === 0).slice(0, 24);
  if (sel.length < 4) return null;
  const cost = f => {
    const K = { f, cx: W / 2, cy: H / 2 };
    let s = 0, n = 0;
    for (const dets of sel) { const p = solvePose(cv, layout, dets, K, scale); if (p) { s += p.rms; n++; } else s += 50, n++; }
    return s / n;
  };
  let best = { f: 0, c: Infinity };
  for (let k = 0; k <= 30; k++) { const f = W * (0.4 + 2.2 * k / 30); const c = cost(f); if (c < best.c) best = { f, c }; }
  let a = best.f - W * 2.2 / 30, b = best.f + W * 2.2 / 30, g = (Math.sqrt(5) - 1) / 2;
  let x1 = b - g * (b - a), x2 = a + g * (b - a), c1 = cost(x1), c2 = cost(x2);
  for (let it = 0; it < 22; it++) {
    if (c1 < c2) { b = x2; x2 = x1; c2 = c1; x1 = b - g * (b - a); c1 = cost(x1); }
    else { a = x1; x1 = x2; c1 = c2; x2 = a + g * (b - a); c2 = cost(x2); }
  }
  const f = (a + b) / 2;
  return { f, rms: cost(f), coarse: best, frames: sel.length };
}
