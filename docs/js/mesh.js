// Naiv surface nets: skalármezőből (belül pozitív) háromszöghálót csinál; Taubin-simítás; normálok.
export function surfaceNets(field, grid, iso = 0) {
  const { nx, ny, nz, dx, min } = grid;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cell = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const F = (i, j, k) => field[(k * ny + j) * nx + i];
  const edges = [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
  const off = [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
  const val = new Float32Array(8);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { val[c] = F(i + off[c][0], j + off[c][1], k + off[c][2]) - iso; if (val[c] > 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((val[a] > 0) === (val[b] > 0)) continue;
      const t = val[a] / (val[a] - val[b]);
      sx += off[a][0] + t * (off[b][0] - off[a][0]); sy += off[a][1] + t * (off[b][1] - off[a][1]); sz += off[a][2] + t * (off[b][2] - off[a][2]); n++;
    }
    cell[(k * cy + j) * cx + i] = pos.length / 3;
    pos.push(min[0] + (i + sx / n) * dx, min[1] + (j + sy / n) * dx, min[2] + (k + sz / n) * dx);
  }
  const idxs = [];
  const C = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= cx || j >= cy || k >= cz) ? -1 : cell[(k * cy + j) * cx + i];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idxs.push(a, c, b, a, d, c); else idxs.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v0 = F(i, j, k) > iso;
    if (i < nx - 1 && v0 !== (F(i + 1, j, k) > iso)) quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k), v0);
    if (j < ny - 1 && v0 !== (F(i, j + 1, k) > iso)) quad(C(i - 1, j, k - 1), C(i - 1, j, k), C(i, j, k), C(i, j, k - 1), v0);
    if (k < nz - 1 && v0 !== (F(i, j, k + 1) > iso)) quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k), v0);
  }
  const positions = new Float32Array(pos), indices = new Uint32Array(idxs);
  // globális tájolás-ellenőrzés: pozitív előjeles térfogat kell
  let vol = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    vol += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
         - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
         + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  if (vol < 0) for (let t = 0; t < indices.length; t += 3) { const x = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = x; }
  return { positions, indices };
}

export function taubinSmooth(mesh, iters = 8, lam = 0.5, mu = -0.53, pinZ0 = true) {
  const { positions: P, indices: I } = mesh, n = P.length / 3;
  const nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2]; nb[a].add(b); nb[a].add(c); nb[b].add(a); nb[b].add(c); nb[c].add(a); nb[c].add(b); }
  const nbr = nb.map(s => Array.from(s));
  const tmp = new Float32Array(P.length);
  const step = l => {
    for (let v = 0; v < n; v++) {
      const q = nbr[v]; if (!q.length) { tmp[3*v] = P[3*v]; tmp[3*v+1] = P[3*v+1]; tmp[3*v+2] = P[3*v+2]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (const u of q) { ax += P[3*u]; ay += P[3*u+1]; az += P[3*u+2]; }
      ax /= q.length; ay /= q.length; az /= q.length;
      tmp[3*v] = P[3*v] + l * (ax - P[3*v]); tmp[3*v+1] = P[3*v+1] + l * (ay - P[3*v+1]); tmp[3*v+2] = P[3*v+2] + l * (az - P[3*v+2]);
    }
    P.set(tmp);
  };
  for (let it = 0; it < iters; it++) { step(lam); step(mu); }
  if (pinZ0) for (let v = 0; v < n; v++) if (P[3*v+2] < 0) P[3*v+2] = 0; // lapos alj
  return mesh;
}

export function vertexNormals(mesh) {
  const { positions: P, indices: I } = mesh, N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b+1] - P[a+1], uz = P[b+2] - P[a+2], vx = P[c] - P[a], vy = P[c+1] - P[a+1], vz = P[c+2] - P[a+2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { N[q] += nx; N[q+1] += ny; N[q+2] += nz; }
  }
  for (let v = 0; v < N.length; v += 3) { const l = Math.hypot(N[v], N[v+1], N[v+2]) || 1; N[v] /= l; N[v+1] /= l; N[v+2] /= l; }
  mesh.normals = N; return mesh;
}

export function meshStats(mesh) {
  const { positions: P, indices: I } = mesh; let vol = 0, area = 0;
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let v = 0; v < P.length; v += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], P[v+a]); mx[a] = Math.max(mx[a], P[v+a]); }
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t+1] * 3, c = I[t+2] * 3;
    const ux = P[b]-P[a], uy = P[b+1]-P[a+1], uz = P[b+2]-P[a+2], vx = P[c]-P[a], vy = P[c+1]-P[a+1], vz = P[c+2]-P[a+2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    area += 0.5 * Math.hypot(nx, ny, nz);
    vol += (P[a]*nx + P[a+1]*ny + P[a+2]*nz) / 6;
  }
  return { vertices: P.length / 3, triangles: I.length / 3, volume_mm3: vol, area_mm2: area, min: mn, max: mx, size_mm: mx.map((m, i) => m - mn[i]) };
}
