// Csúcsszínek: minden csúcshoz a normálishoz legjobban illeszkedő 2 nézet képéből mintavételezünk.
import { project, camCenter } from './geom.js';

export async function colorVertices(mesh, views, getImage, onProgress) {
  const P = mesh.positions, N = mesh.normals, nv = P.length / 3;
  const best = new Int16Array(nv * 2).fill(-1), bw = new Float32Array(nv * 2);
  const centers = views.map(v => camCenter(v.pose));
  for (let v = 0; v < nv; v++) {
    let b1 = -1, w1 = 0.25, b2 = -1, w2 = 0.25;
    for (let i = 0; i < views.length; i++) {
      const c = centers[i];
      let dx = c[0] - P[3*v], dy = c[1] - P[3*v+1], dz = c[2] - P[3*v+2];
      const l = Math.hypot(dx, dy, dz) || 1;
      const d = (dx * N[3*v] + dy * N[3*v+1] + dz * N[3*v+2]) / l;
      if (d > w1) { b2 = b1; w2 = w1; b1 = i; w1 = d; } else if (d > w2) { b2 = i; w2 = d; }
    }
    best[2*v] = b1; best[2*v+1] = b2; bw[2*v] = b1 >= 0 ? w1 : 0; bw[2*v+1] = b2 >= 0 ? w2 : 0;
  }
  const acc = new Float32Array(nv * 3), wsum = new Float32Array(nv);
  for (let i = 0; i < views.length; i++) {
    const img = await getImage(views[i].index);
    const { data, width: W, height: H } = img, vw = views[i];
    for (let v = 0; v < nv; v++) for (let s = 0; s < 2; s++) {
      if (best[2*v+s] !== i) continue;
      const q = project(vw.pose, vw.K, [P[3*v], P[3*v+1], P[3*v+2]]);
      if (q[0] < 1 || q[1] < 1 || q[0] > W - 2 || q[1] > H - 2) continue;
      const x0 = q[0] | 0, y0 = q[1] | 0, fx = q[0] - x0, fy = q[1] - y0;
      const w = bw[2*v+s] ** 2;
      for (let ch = 0; ch < 3; ch++) {
        const o = (y0 * W + x0) * 4 + ch;
        const c = (data[o] * (1 - fx) + data[o + 4] * fx) * (1 - fy) + (data[o + 4 * W] * (1 - fx) + data[o + 4 * W + 4] * fx) * fy;
        acc[3*v+ch] += c * w;
      }
      wsum[v] += w;
    }
    if (onProgress) onProgress((i + 1) / views.length);
  }
  const colors = new Uint8Array(nv * 3);
  for (let v = 0; v < nv; v++) for (let ch = 0; ch < 3; ch++) colors[3*v+ch] = wsum[v] > 0 ? Math.round(acc[3*v+ch] / wsum[v]) : 170;
  mesh.colors = colors;
  return mesh;
}
