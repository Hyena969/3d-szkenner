// Sziluett-faragás (visual hull) robusztus, lágy változatban + sík-megszorítás.
//
// v2.1: a v2 csak 1 hibás nézetet tűrt voxelenként (a második legkisebb
// előjeles távolság döntött). Valódi fotókon a maszkok zajosak (árnyék,
// szín-összeolvadás, GrabCut-hiba), ezért 36 nézetnél szinte minden voxelt
// legalább 2 nézet „megölt”, és üres modell lett, pedig a pózok jók voltak.
//
// Most voxelenként a legkisebb L előjeles távolságot tartjuk meg, és ebből
// több engedékenységi küszöb is kiértékelhető ugyanabból a számításból:
//   allow = hány nézet mondhat ellent (maszkon kívül) egy voxelnek.
// A legszigorúbb, még értelmes modellt adó küszöböt választjuk; ha az
// alapküszöb üres/túl kicsi, előbb a legtöbb voxelt megölő (kiugró) nézeteket
// dobjuk el, utána fokozatosan engedékenyebb küszöböt próbálunk, végül
// részleges modellt adunk figyelmeztetéssel a néma üres helyett.
//
// views: [{pose:{R,t}, K:{f,cx,cy}, W, H, crop:{x0,y0,s,cw,ch,sd}, index?}]
// grid: {min:[x,y,z], dx, nx, ny, nz}  — a mintapontok a rács csúcsain vannak.
export function makeGrid(R, Hroi, N) {
  const dx = Math.max(2 * R, Hroi) / N;
  const nx = Math.ceil(2 * R / dx) + 1, nz = Math.ceil((Hroi + 2 * dx) / dx) + 1;
  return { min: [-R, -R, -2 * dx], dx, nx, ny: nx, nz };
}

// Egy nézet előjeles távolsága egy világpontra (mm, maszkon belül pozitív).
function sdAt(v, px, py, pz) {
  const R = v.pose.R, t = v.pose.t, { f, cx, cy } = v.K, c = v.crop;
  const zc = R[6] * px + R[7] * py + R[8] * pz + t[2];
  if (zc < 1) return null;
  const u = f * (R[0] * px + R[1] * py + R[2] * pz + t[0]) / zc + cx;
  const w = f * (R[3] * px + R[4] * py + R[5] * pz + t[1]) / zc + cy;
  if (u < 0 || w < 0 || u >= v.W - 1 || w >= v.H - 1) return null;
  const uc = (u - c.x0) * c.s, vc = (w - c.y0) * c.s;
  if (uc < 0 || vc < 0 || uc >= c.cw - 1 || vc >= c.ch - 1) return -3;
  const iu = uc | 0, iv = vc | 0, fu = uc - iu, fv = vc - iv, o = iv * c.cw + iu, sd = c.sd;
  return (sd[o] * (1 - fu) + sd[o + 1] * fu) * (1 - fv) + (sd[o + c.cw] * (1 - fu) + sd[o + c.cw + 1] * fu) * fv;
}

// Voxelenként a legkisebb L távolság + hány nézet látta a voxelt.
function smallestDistances(views, grid, L, onProgress) {
  const { nx, ny, nz, dx, min } = grid, total = nx * ny * nz;
  const small = new Float32Array(total * L).fill(1e9);
  const cnt = new Uint8Array(total);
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
          cnt[idx]++;
          const base = idx * L;
          if (val < small[base + L - 1]) {
            let p = L - 1;
            while (p > 0 && small[base + p - 1] > val) { small[base + p] = small[base + p - 1]; p--; }
            small[base + p] = val;
          }
        }
      }
    }
    if (onProgress) onProgress((vi + 1) / views.length);
  });
  return { small, cnt };
}

function isBoundary(grid, i, j, k) {
  const { nx, ny, nz, dx, min } = grid;
  return min[2] + k * dx < -1e-6 || i === 0 || j === 0 || k === nz - 1 || i === nx - 1 || j === ny - 1;
}

// Mező adott engedékenységgel: az (allow+1)-edik legkisebb távolság + bias (mm).
function fieldFrom(small, cnt, grid, L, allow, bias) {
  const { nx, ny, nz } = grid, total = nx * ny * nz;
  const field = new Float32Array(total);
  const rank = Math.min(allow, L - 1);
  let idx = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, idx++) {
    let v;
    if (cnt[idx] === 0) v = 30;
    else if (cnt[idx] <= rank) v = small[idx * L + cnt[idx] - 1] + bias;
    else v = small[idx * L + rank] + bias;
    if (isBoundary(grid, i, j, k)) v = -1;
    field[idx] = v;
  }
  return field;
}

function countInside(field) {
  let n = 0;
  for (let i = 0; i < field.length; i++) if (field[i] > 0) n++;
  return n;
}

// Nézetenként: a konszenzus-modell voxeleinek hány százalékát öli meg erősen
// (sd < -2 mm) az adott nézet maszkja. Kiugró érték hibás maszkra utal.
function killFractions(views, grid, insideIdx) {
  const { nx, ny, dx, min } = grid;
  return views.map(v => {
    let seen = 0, killed = 0;
    for (let n = 0; n < insideIdx.length; n++) {
      const id = insideIdx[n], i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0;
      const val = sdAt(v, min[0] + i * dx, min[1] + j * dx, min[2] + k * dx);
      if (val === null) continue;
      seen++;
      if (val < -2) killed++;
    }
    return seen ? killed / seen : 0;
  });
}

export function carveDetailed(views, grid, onProgress, opts = {}) {
  const total = grid.nx * grid.ny * grid.nz;
  const L = Math.max(3, Math.min(10, views.length, total > 600000 ? 6 : 10));
  const minVoxels = opts.minVoxels ?? Math.max(150, Math.round(total * 0.0008));
  const capAllow = Math.max(1, Math.min(L - 1, Math.floor(views.length * 0.3)));
  const log = [];
  let active = views.slice();
  let dropped = [];

  const evaluate = (vs) => {
    const { small, cnt } = smallestDistances(vs, grid, L, onProgress);
    const table = [];
    for (let allow = 1; allow <= capAllow; allow++) {
      const field = fieldFrom(small, cnt, grid, L, allow, 0);
      table.push({ allow, bias: 0, inside: countInside(field), field });
    }
    return { small, cnt, table };
  };

  let ev = evaluate(active);
  log.push(`faragás küszöbönként (belső voxel): ` +
    ev.table.map(t => `${t.allow} ellentmondó nézet engedve: ${t.inside}`).join(', '));

  // Elfogadható küszöb: elég voxel ÉS nem zsugorodott össze a konszenzushoz
  // képest (a rontott maszkok a régi szabállyal nem üres, hanem erősen
  // összezsugorodott modellt adtak – azt is el kell kapni).
  const pickFrom = (table) => {
    const consensus = table[table.length - 1].inside;
    return table.find(t => t.inside >= minVoxels && t.inside >= 0.35 * consensus) || null;
  };
  let chosen = pickFrom(ev.table);
  let level = chosen && chosen.allow === 1 ? 'alap' : chosen ? 'engedékeny' : 'alap';

  // Ha csak nagyon engedékeny küszöb (allow>=3) ad modellt, előbb próbáljuk
  // eldobni a kiugró nézeteket: az általában jobb formát ad, mint az engedékenység.
  if ((!chosen || chosen.allow >= 3) && active.length > 10) {
    const consensus = ev.table[ev.table.length - 1].field;
    const insideIdx = insideList(consensus, grid);
    if (insideIdx.length >= minVoxels) {
      const kills = killFractions(active, grid, insideIdx);
      const sorted = kills.slice().sort((a, b) => a - b);
      const median = sorted[sorted.length >> 1];
      const bad = active
        .map((v, i) => ({ v, kill: kills[i] }))
        .filter(x => x.kill > 0.45 && x.kill > median + 0.25)
        .sort((a, b) => b.kill - a.kill)
        .slice(0, Math.max(1, Math.floor(active.length / 3)));
      if (bad.length && active.length - bad.length >= 8) {
        dropped = bad.map(x => ({ index: x.v.index ?? null, kill: +x.kill.toFixed(2) }));
        const badSet = new Set(bad.map(x => x.v));
        active = active.filter(v => !badSet.has(v));
        log.push(`faragás: ${bad.length} kiugró nézet eldobva (kép: ${dropped.map(d => d.index == null ? '?' : '#' + (d.index + 1)).join(', ')}; ` +
          `a konszenzus-voxelek ${dropped.map(d => Math.round(d.kill * 100) + '%').join(', ')}-át ölték meg)`);
        const ev2 = evaluate(active);
        log.push(`faragás eldobás után küszöbönként: ` +
          ev2.table.map(t => `${t.allow}: ${t.inside}`).join(', '));
        const chosen2 = pickFrom(ev2.table);
        if (chosen2) { ev = ev2; chosen = chosen2; level = 'nézet-eldobás'; }
        else if (!chosen) ev = ev2;
      }
    }
  }

  if (!chosen) {
    for (const bias of [1, 2, 3]) {
      const field = fieldFrom(ev.small, ev.cnt, grid, L, capAllow, bias);
      const inside = countInside(field);
      log.push(`faragás: ${capAllow} ellentmondó nézet + ${bias} mm maszk-tágítás: ${inside} belső voxel`);
      if (inside >= minVoxels) { chosen = { allow: capAllow, bias, inside, field }; level = 'engedékeny'; break; }
      if (!chosen || inside > chosen.inside) chosen = { allow: capAllow, bias, inside, field };
    }
    if (chosen && chosen.inside > 0 && level === 'alap') level = 'részleges';
  }

  const stats = {
    viewsUsed: active.length,
    viewsTotal: views.length,
    dropped,
    allow: chosen ? chosen.allow : capAllow,
    biasMm: chosen ? chosen.bias : 0,
    insideVoxels: chosen ? chosen.inside : 0,
    minVoxels,
    level,
    table: ev.table.map(t => ({ allow: t.allow, inside: t.inside })),
    log,
  };
  return { field: chosen ? chosen.field : fieldFrom(ev.small, ev.cnt, grid, L, capAllow, 3), stats };
}

export function carve(views, grid, onProgress) {
  return carveDetailed(views, grid, onProgress).field;
}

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
