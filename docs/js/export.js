// Exportok: GLB (méter, színekkel), PLY (színekkel), OBJ (csúcsszínekkel), STL (3D nyomtatáshoz). Mind Uint8Array/Blob-ba.
const enc = new TextEncoder();

export function toSTL(mesh) {
  const { positions: P, indices: I } = mesh, nt = I.length / 3, buf = new ArrayBuffer(84 + nt * 50), dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  for (let t = 0; t < nt; t++) {
    const o = 84 + t * 50, a = I[3*t] * 3, b = I[3*t+1] * 3, c = I[3*t+2] * 3;
    const ux = P[b]-P[a], uy = P[b+1]-P[a+1], uz = P[b+2]-P[a+2], vx = P[c]-P[a], vy = P[c+1]-P[a+1], vz = P[c+2]-P[a+2];
    let nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx; const l = Math.hypot(nx, ny, nz) || 1;
    [nx/l, ny/l, nz/l, P[a], P[a+1], P[a+2], P[b], P[b+1], P[b+2], P[c], P[c+1], P[c+2]].forEach((x, i) => dv.setFloat32(o + 4 * i, x, true));
  }
  return new Uint8Array(buf);
}

export function toOBJ(mesh) {
  const { positions: P, indices: I, colors: C } = mesh, out = ['# 3D szkenner (mm)'];
  for (let v = 0; v < P.length; v += 3) out.push(`v ${P[v].toFixed(3)} ${P[v+1].toFixed(3)} ${P[v+2].toFixed(3)}` + (C ? ` ${(C[v]/255).toFixed(4)} ${(C[v+1]/255).toFixed(4)} ${(C[v+2]/255).toFixed(4)}` : ''));
  for (let t = 0; t < I.length; t += 3) out.push(`f ${I[t]+1} ${I[t+1]+1} ${I[t+2]+1}`);
  return enc.encode(out.join('\n') + '\n');
}

export function toPLY(mesh) {
  const { positions: P, indices: I, colors: C } = mesh, nv = P.length / 3, nt = I.length / 3;
  const head = enc.encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${nt}\nproperty list uchar int vertex_indices\nend_header\n`);
  const body = new ArrayBuffer(nv * 15 + nt * 13), dv = new DataView(body);
  let o = 0;
  for (let v = 0; v < nv; v++) { for (let k = 0; k < 3; k++) { dv.setFloat32(o, P[3*v+k], true); o += 4; } for (let k = 0; k < 3; k++) dv.setUint8(o++, C ? C[3*v+k] : 180); }
  for (let t = 0; t < nt; t++) { dv.setUint8(o++, 3); for (let k = 0; k < 3; k++) { dv.setInt32(o, I[3*t+k], true); o += 4; } }
  const out = new Uint8Array(head.length + body.byteLength); out.set(head); out.set(new Uint8Array(body), head.length); return out;
}

export function toGLB(mesh, scale = 0.001) { // mm -> m
  const { positions: P, indices: I, normals: N, colors: C } = mesh, nv = P.length / 3;
  const pos = new Float32Array(P.length); for (let i = 0; i < P.length; i++) pos[i] = P[i] * scale;
  const col = new Uint8Array(nv * 4); for (let v = 0; v < nv; v++) { col[4*v] = C ? C[3*v] : 180; col[4*v+1] = C ? C[3*v+1] : 180; col[4*v+2] = C ? C[3*v+2] : 180; col[4*v+3] = 255; }
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let v = 0; v < nv; v++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[3*v+k]); mx[k] = Math.max(mx[k], pos[3*v+k]); }
  const chunks = [new Uint8Array(pos.buffer), new Uint8Array(N.buffer, N.byteOffset, N.byteLength), col, new Uint8Array(I.buffer, I.byteOffset, I.byteLength)];
  const lens = chunks.map(c => c.byteLength), pad = n => (4 - n % 4) % 4;
  let off = 0; const views = chunks.map((c, i) => { const v = { buffer: 0, byteOffset: off, byteLength: lens[i], target: i === 3 ? 34963 : 34962 }; off += lens[i] + pad(lens[i]); return v; });
  const bin = new Uint8Array(off); off = 0; chunks.forEach((c, i) => { bin.set(c, off); off += lens[i] + pad(lens[i]); });
  const gltf = {
    asset: { version: '2.0', generator: '3D szkenner' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: true }],
    buffers: [{ byteLength: bin.byteLength }], bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: nv, type: 'VEC3', min: mn, max: mx },
      { bufferView: 1, componentType: 5126, count: nv, type: 'VEC3' },
      { bufferView: 2, componentType: 5121, normalized: true, count: nv, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: I.length, type: 'SCALAR' },
    ],
  };
  let js = enc.encode(JSON.stringify(gltf)); const jp = pad(js.length);
  const jsonChunk = new Uint8Array(js.length + jp).fill(0x20); jsonChunk.set(js);
  const total = 12 + 8 + jsonChunk.length + 8 + bin.length, out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonChunk.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(jsonChunk, 20);
  const o2 = 20 + jsonChunk.length; dv.setUint32(o2, bin.length, true); dv.setUint32(o2 + 4, 0x004E4942, true); out.set(bin, o2 + 8);
  return out;
}
