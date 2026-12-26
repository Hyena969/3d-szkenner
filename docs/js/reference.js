// A nyomtatott lap ismert képe alapján megmondja, melyik pixel "lap-szerű" (egyezik a várt képpel, árnyékot is tűrve)
// és melyik "tárgy-szerű". Csak előzetes a GrabCuthoz, nem kemény feltétel.
export function parsePGM(buf) { // ArrayBuffer -> {data,width,height}
  const u = new Uint8Array(buf); let p = 0, tok = [];
  while (tok.length < 4) { let s = ''; while (u[p] <= 32) p++; while (u[p] > 32) s += String.fromCharCode(u[p++]); tok.push(s); }
  p++; return { width: +tok[1], height: +tok[2], data: u.subarray(p) };
}

function homographyToImage(pose, K, board, scale) { // lap-pixel -> kép-pixel (3x3, sorfolytonos)
  const R = pose.R, t = pose.t, pxmm = 4, [cu, cv_] = board.originUV, k = scale / pxmm;
  // M: sheet px -> világ (X,Y,1)
  const M = [k, 0, -cu * scale, 0, -k, cv_ * scale, 0, 0, 1];
  const A = [R[0], R[1], t[0], R[3], R[4], t[1], R[6], R[7], t[2]]; // [r1 r2 t]
  const mul = (a, b) => { const o = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let l = 0; l < 3; l++) o[i * 3 + j] += a[i * 3 + l] * b[l * 3 + j]; return o; };
  const Km = [K.f, 0, K.cx, 0, K.f, K.cy, 0, 0, 1];
  return mul(Km, mul(A, M));
}

function warp(cv, refMat, Himg, T, outW, outH) {
  const mul = (a, b) => { const o = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let l = 0; l < 3; l++) o[i * 3 + j] += a[i * 3 + l] * b[l * 3 + j]; return o; };
  const Mm = cv.matFromArray(3, 3, cv.CV_64F, mul(T, Himg)), dst = new cv.Mat();
  cv.warpPerspective(refMat, dst, Mm, new cv.Size(outW, outH), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
  Mm.delete(); return dst;
}

export function makeRef(cv, refImg, board) {
  const m = new cv.Mat(refImg.height, refImg.width, cv.CV_8UC1); m.data.set(refImg.data);
  return { mat: m, board };
}

// small: cv.Mat (RGBA, a kivágat csökkentett képe). Visszaad Uint8Array(cw*ch): 0 ismeretlen, 1 egyezik, 2 eltér.
export function referenceClass(cv, ref, rgba, W, H, pose, K, scale, dets, x0, y0, s, cw, ch, small) {
  const Himg = homographyToImage(pose, K, ref.board, scale);
  // 1) fotometriai illesztés: G ≈ a*ref + b a látott markerek területén (egész kép, kicsinyítve)
  const sg = 0.4, gw = Math.round(W * sg), gh = Math.round(H * sg);
  const sm = new cv.Mat(), gg = new cv.Mat();
  cv.resize(rgba, sm, new cv.Size(gw, gh), 0, 0, cv.INTER_AREA); cv.cvtColor(sm, gg, cv.COLOR_RGBA2GRAY);
  const wr = warp(cv, ref.mat, Himg, [sg, 0, 0, 0, sg, 0, 0, 0, 1], gw, gh);
  const qm = new cv.Mat(gh, gw, cv.CV_8UC1, new cv.Scalar(0));
  for (const d of dets) {
    const q = [0, 1, 2, 3].map(k => [d.pts[2 * k] * sg, d.pts[2 * k + 1] * sg]);
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    const pm = cv.matFromArray(4, 1, cv.CV_32SC2, q.flatMap(p => [Math.round(cx + (p[0] - cx) * 0.8), Math.round(cy + (p[1] - cy) * 0.8)]));
    cv.fillConvexPoly(qm, pm, new cv.Scalar(255)); pm.delete();
  }
  let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0; const qd = qm.data, wd = wr.data, gd = gg.data;
  for (let i = 0; i < gw * gh; i++) if (qd[i] && wd[i]) { const x = wd[i], y = gd[i]; sx += x; sy += y; sxx += x * x; sxy += x * y; n++; }
  let a = 1, b = 0;
  if (n > 200) { const den = n * sxx - sx * sx; if (den > 1e-6) { a = (n * sxy - sx * sy) / den; b = (sy - a * sx) / n; } }
  if (!(a > 0.15 && a < 3)) { a = 1; b = 0; }
  sm.delete(); gg.delete(); wr.delete(); qm.delete();
  // 2) a kivágat felbontásán: egyezés/eltérés
  const wc = warp(cv, ref.mat, Himg, [s, 0, -x0 * s, 0, s, -y0 * s, 0, 0, 1], cw, ch);
  const cls = new Uint8Array(cw * ch), rd = wc.data, sd = small.data;
  for (let i = 0; i < cw * ch; i++) {
    if (!rd[i]) continue;
    const e = a * rd[i] + b, r = sd[4 * i], g = sd[4 * i + 1], bl = sd[4 * i + 2];
    const G = 0.299 * r + 0.587 * g + 0.114 * bl, chroma = Math.max(r, g, bl) - Math.min(r, g, bl);
    const match = e > 110 ? (G > 0.5 * e && chroma < 45) : (Math.abs(G - e) < 50 && chroma < 60);
    cls[i] = match ? 1 : 2;
  }
  wc.delete();
  // zajszűrés: 3x3-as nyitás a "tárgy-szerű" pixeleken
  const er = new Uint8Array(cw * ch), out = cls.slice();
  for (let y = 1; y < ch - 1; y++) for (let x = 1; x < cw - 1; x++) { const i = y * cw + x; if (cls[i] === 2 && cls[i - 1] === 2 && cls[i + 1] === 2 && cls[i - cw] === 2 && cls[i + cw] === 2) er[i] = 1; }
  for (let y = 1; y < ch - 1; y++) for (let x = 1; x < cw - 1; x++) { const i = y * cw + x; if (cls[i] === 2 && !(er[i] || er[i - 1] || er[i + 1] || er[i - cw] || er[i + cw])) out[i] = 1; }
  return out;
}
