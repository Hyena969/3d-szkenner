// Tárgy-körvonal (sziluett) kinyerése nézetenként: GrabCut a lap-geometriából adódó előzetes tudással.
import { project, convexHull } from './geom.js';
import { hullMaskInto } from './carve.js';
import { referenceClass } from './reference.js';

// chamfer (3,4) távolság-transzformáció: minden pixelre a legközelebbi "set==1" pixel távolsága (px)
function distTo(set, w, h) {
  const INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = set[i] ? 0 : INF;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 3);
    if (y > 0) { v = Math.min(v, d[i - w] + 3); if (x > 0) v = Math.min(v, d[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
    if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4); if (x > 0) v = Math.min(v, d[i + w - 1] + 4); }
    d[i] = v;
  }
  for (let i = 0; i < w * h; i++) d[i] = d[i] / 3;
  return d;
}

function largestComponent(fg, w, h, seedX, seedY) {
  const lab = new Int32Array(w * h), sizes = [0]; let nl = 0;
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!fg[s] || lab[s]) continue;
    nl++; sizes.push(0); stack.push(s); lab[s] = nl;
    while (stack.length) {
      const i = stack.pop(); sizes[nl]++;
      const x = i % w, y = (i / w) | 0;
      if (x > 0 && fg[i - 1] && !lab[i - 1]) { lab[i - 1] = nl; stack.push(i - 1); }
      if (x < w - 1 && fg[i + 1] && !lab[i + 1]) { lab[i + 1] = nl; stack.push(i + 1); }
      if (y > 0 && fg[i - w] && !lab[i - w]) { lab[i - w] = nl; stack.push(i - w); }
      if (y < h - 1 && fg[i + w] && !lab[i + w]) { lab[i + w] = nl; stack.push(i + w); }
    }
  }
  let best = 0, bs = 0;
  for (let l = 1; l <= nl; l++) if (sizes[l] > bs) { bs = sizes[l]; best = l; }
  const sl = lab[Math.min(h - 1, Math.max(0, seedY)) * w + Math.min(w - 1, Math.max(0, seedX))];
  if (sl && sizes[sl] > bs * 0.5) best = sl;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = lab[i] === best && best ? 1 : 0;
  return out;
}

// rgba: cv.Mat (CV_8UC4, teljes kép). roi = {R, H} (mm) a tárgy befoglaló hengere.
export function segmentView(cv, rgba, W, H, pose, K, dets, layout, roi, scale = 1, override = null, prior = null, ref = null) {
  const pts = [];
  for (let a = 0; a < 48; a++) {
    const th = a / 48 * 2 * Math.PI;
    for (const z of [0, roi.H]) { const q = project(pose, K, [roi.R * Math.cos(th), roi.R * Math.sin(th), z]); if (q[2] <= 1) return null; pts.push([q[0], q[1]]); }
  }
  const hull = convexHull(pts);
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  for (const p of hull) { xmin = Math.min(xmin, p[0]); xmax = Math.max(xmax, p[0]); ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); }
  const mx = (xmax - xmin) * 0.06 + 4, my = (ymax - ymin) * 0.06 + 4;
  const x0 = Math.max(0, Math.floor(xmin - mx)), y0 = Math.max(0, Math.floor(ymin - my));
  const x1 = Math.min(W, Math.ceil(xmax + mx)), y1 = Math.min(H, Math.ceil(ymax + my));
  const w = x1 - x0, h = y1 - y0;
  if (w < 24 || h < 24) return null;
  const s = Math.min(1, 420 / Math.max(w, h)), cw = Math.max(8, Math.round(w * s)), ch = Math.max(8, Math.round(h * s));
  const toC = p => [Math.round((p[0] - x0) * s), Math.round((p[1] - y0) * s)];
  const seeds = [0.25, 0.4, 0.55].map(f => project(pose, K, [0, 0, roi.H * f * 0.8]));
  const fg = new Uint8Array(cw * ch);
  if (override) {
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const X = Math.min(W - 1, x0 + Math.round(x / s)), Y = Math.min(H - 1, y0 + Math.round(y / s)); fg[y * cw + x] = override[Y * W + X] ? 1 : 0; }
  } else {
    const roiMat = rgba.roi(new cv.Rect(x0, y0, w, h));
    const small = new cv.Mat(), rgb = new cv.Mat();
    cv.resize(roiMat, small, new cv.Size(cw, ch), 0, 0, cv.INTER_AREA);
    cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);
    const mask = new cv.Mat(ch, cw, cv.CV_8UC1, new cv.Scalar(0));
    const poly = ps => cv.matFromArray(ps.length, 1, cv.CV_32SC2, ps.flatMap(p => p));
    if (!prior) { const hm = poly(hull.map(toC)); cv.fillConvexPoly(mask, hm, new cv.Scalar(3)); hm.delete(); }
    if (prior) { // 2. kör: a 3D burok vetülete adja az előzetest (biztos belső mag, valószínű perem, a többi háttér)
      const P = hullMaskInto(prior.inside, prior.grid, pose, K, x0, y0, s, cw, ch), notP = P.map(x => x ? 0 : 1);
      const dOut = distTo(P, cw, ch), dIn = distTo(notP, cw, ch), md0 = mask.data;
      for (let i = 0; i < cw * ch; i++) md0[i] = (P[i] && dIn[i] > 5) ? 1 : (P[i] || dOut[i] <= 3) ? 3 : 0;
    }
    if (!prior && ref) {
      const cls = referenceClass(cv, ref, rgba, W, H, pose, K, scale, dets, x0, y0, s, cw, ch, small), md1 = mask.data;
      const nearObj = distTo(cls.map(c => c === 2 ? 1 : 0), cw, ch);
      for (let i = 0; i < cw * ch; i++) { if (md1[i] !== 3 || !cls[i]) continue; md1[i] = cls[i] === 2 ? 3 : (nearObj[i] > 6 ? 0 : 2); }
    }
    // a látott (nem takart) markerek biztosan háttér
    for (const d of dets) {
      const q = [0, 1, 2, 3].map(k => [d.pts[2 * k], d.pts[2 * k + 1]]);
      const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      const g = q.map(p => toC([cx + (p[0] - cx) * 1.12, cy + (p[1] - cy) * 1.12]));
      const pm = poly(g); cv.fillConvexPoly(mask, pm, new cv.Scalar(0)); pm.delete();
    }
    // biztos előtér: kis kör a tárgy-tengely mentén
    const rr = Math.max(2, Math.round(K.f * Math.min(roi.R, roi.H) * 0.12 / seeds[1][2] * s));
    if (!prior) for (const q of seeds) { const c = toC(q); cv.circle(mask, new cv.Point(c[0], c[1]), rr, new cv.Scalar(1), -1); }
    const bgd = new cv.Mat(), fgd = new cv.Mat();
    cv.grabCut(rgb, mask, new cv.Rect(0, 0, cw, ch), bgd, fgd, 4, cv.GC_INIT_WITH_MASK);
    const md = mask.data;
    for (let i = 0; i < cw * ch; i++) fg[i] = (md[i] === 1 || md[i] === 3) ? 1 : 0;
    roiMat.delete(); small.delete(); rgb.delete(); mask.delete(); bgd.delete(); fgd.delete();
  }
  const sc = toC(seeds[1]);
  const clean = largestComponent(fg, cw, ch, sc[0], sc[1]);
  // előjeles távolság (mm): belül pozitív
  const bgSet = new Uint8Array(cw * ch);
  for (let i = 0; i < cw * ch; i++) bgSet[i] = clean[i] ? 0 : 1;
  const dIn = distTo(bgSet, cw, ch), dOut = distTo(clean, cw, ch);
  const zc = project(pose, K, [0, 0, roi.H / 2])[2];
  const mmPerPx = zc / K.f / s;
  const sd = new Float32Array(cw * ch);
  for (let i = 0; i < cw * ch; i++) sd[i] = (clean[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5)) * mmPerPx;
  // Érinti-e a maszk a ROI-vetület szélét? Ha igen, a tárgy valószínűleg
  // nagyobb a beállított magasságnál/sugárnál, és a körvonal csonka.
  const hullC = hull.map(toC);
  const hx0 = Math.min(...hullC.map(q => q[0])), hx1 = Math.max(...hullC.map(q => q[0]));
  const hy0 = Math.min(...hullC.map(q => q[1])), hy1 = Math.max(...hullC.map(q => q[1]));
  let mx0 = cw, mx1 = -1, my0 = ch, my1 = -1;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (clean[y * cw + x]) {
    if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y;
  }
  const touchTop = my1 >= 0 && my0 <= hy0 + 2;
  const touchSide = mx1 >= 0 && (mx0 <= hx0 + 2 || mx1 >= hx1 - 2);
  return { x0, y0, w, h, s, cw, ch, sd, mask: clean, touchTop, touchSide };
}
