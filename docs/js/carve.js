// Sziluett-faragás (visual hull) lágy, kiugró-tűrő változatban + sík-megszorítás.
// views: [{pose:{R,t}, K:{f,cx,cy}, W, H, crop:{x0,y0,s,cw,ch,sd}}]
// grid: {min:[x,y,z], dx, nx, ny, nz}  — a mintapontok a rács csúcsain vannak.
export function makeGrid(R, Hroi, N) {
  const dx = Math.max(2 * R, Hroi) / N;
  const nx = Math.ceil(2 * R / dx) + 1, nz = Math.ceil((Hroi + 2 * dx) / dx) + 1;
  return { min: [-R, -R, -2 * dx], dx, nx, ny: nx, nz };
}

export function carve(views, grid, onProgress) {
  const { nx, ny, nz, dx, min } = grid, total = nx * ny * nz;
  const m1 = new Float32Array(total).fill(1e9), m2 = new Float32Array(total).fill(1e9), cnt = new Uint8Array(total);
  views.forEach((v, vi) => {
    const R = v.pose.R, t = v.pose.t, { f, cx, cy } = v.K, c = v.crop;
    const W = v.W, H = v.H, sd = c.sd, cw = c.cw, ch = c.ch;
    let idx = 0;
    for (let k = 0; k < nz; k++) {
      const pz = min[2] + k * dx;
      for (let j = 0; j < ny; j++) {
        const py = min[1] + j * dx;
        const bx = R[1] * py + R[2] * pz + t[0], by = R[4] * py + R[5] * pz + t[1], bz = R[7] * py + R[8] * pz + t[2];
        for (let i = 0; i < nx; i++, idx++) {
          const px = min[0] + i * dx;
          const zc = R[6] * px + bz;
          if (zc < 1) continue;
          const u = f * (R[0] * px + bx) / zc + cx, w = f * (R[3] * px + by) / zc + cy;
          if (u < 0 || w < 0 || u >= W - 1 || w >= H - 1) continue;
          let val;
          const uc = (u - c.x0) * c.s, vc = (w - c.y0) * c.s;
          if (uc < 0 || vc < 0 || uc >= cw - 1 || vc >= ch - 1) val = -3;
          else {
            const iu = uc | 0, iv = vc | 0, fu = uc - iu, fv = vc - iv, o = iv * cw + iu;
            val = (sd[o] * (1 - fu) + sd[o + 1] * fu) * (1 - fv) + (sd[o + cw] * (1 - fu) + sd[o + cw + 1] * fu) * fv;
          }
          const a = m1[idx];
          if (val < a) { m2[idx] = a; m1[idx] = val; } else if (val < m2[idx]) m2[idx] = val;
          cnt[idx]++;
        }
      }
    }
    if (onProgress) onProgress((vi + 1) / views.length);
  });
  const field = new Float32Array(total);
  let idx = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, idx++) {
    let v = cnt[idx] >= 2 ? m2[idx] : cnt[idx] === 1 ? m1[idx] : 30;
    const z = min[2] + k * dx;
    if (z < -1e-6) v = -1;                       // a lap alatt nincs semmi
    if (i === 0 || j === 0 || k === nz - 1 || i === nx - 1 || j === ny - 1) v = -1; // zárt háló
    field[idx] = v;
  }
  return field;
}

// A faragott test belső mintapontjai (field>0), és ezek vetítése egy nézet kivágatába (második körös GrabCut előzetese).
export function insideList(field, grid) {
  const idx = []; const { nx, ny, nz } = grid;
  for (let i = 0; i < nx * ny * nz; i++) if (field[i] > 0) idx.push(i);
  return Uint32Array.from(idx);
}
export function hullMaskInto(inside, grid, pose, K, x0, y0, s, cw, ch) {
  const out = new Uint8Array(cw * ch), { nx, ny, dx, min } = grid, R = pose.R, t = pose.t;
  for (let n = 0; n < inside.length; n++) {
    const id = inside[n], i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0;
    const px = min[0] + i * dx, py = min[1] + j * dx, pz = min[2] + k * dx;
    const z = R[6] * px + R[7] * py + R[8] * pz + t[2]; if (z < 1) continue;
    const u = (K.f * (R[0] * px + R[1] * py + R[2] * pz + t[0]) / z + K.cx - x0) * s, v = (K.f * (R[3] * px + R[4] * py + R[5] * pz + t[1]) / z + K.cy - y0) * s;
    const h = Math.ceil(K.f * dx / z * s * 0.5) + 1, ix = Math.round(u), iy = Math.round(v);
    for (let yy = Math.max(0, iy - h); yy <= Math.min(ch - 1, iy + h); yy++) for (let xx = Math.max(0, ix - h); xx <= Math.min(cw - 1, ix + h); xx++) out[yy * cw + xx] = 1;
  }
  return out;
}
