// Általános robusztusság-teszt többféle szintetikus alakon (v2.2):
// lapos korong, magas torony (alap magasság kevés -> automatikus növelés),
// L-alak homorú résszel, részletgazdag halmozott hasábok.
// A sziluettek pontos vetületek; a pózok a demó-lapképekből jönnek.
// Használat: node test/shapes_test.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { DEMO, renderDemoView, demoCamera } from '../docs/js/demo.js';
import { runPipeline } from '../docs/js/pipeline.js';
import { parsePGM } from '../docs/js/reference.js';

const require = createRequire(import.meta.url);
const { PNG } = require('../../v1/node_modules/pngjs');
let cv = require('../../v1/node_modules/@techstark/opencv-js');
if (cv && typeof cv.then === 'function') cv = await cv;
else if (!cv.Mat) await new Promise(r => { cv.onRuntimeInitialized = r; });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const board = JSON.parse(fs.readFileSync(path.join(root, 'docs/board.json'), 'utf8'));
const png = PNG.sync.read(fs.readFileSync(path.join(root, 'docs/board_a4.png')));
const sheet = { data: png.data, width: png.width, height: png.height, pxPerMm: board.pxPerMm };
const views = [];
for (let i = 0; i < DEMO.views; i++) views.push(renderDemoView(sheet, i, true));
const getImage = async i => ({ data: views[i].data, width: DEMO.W, height: DEMO.H });
const ref = parsePGM(fs.readFileSync(path.join(root, 'docs/board_ref.pgm')));

function project(cam, p) {
  const q = cam.R.map((r, k) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + cam.t[k]);
  return [DEMO.W / 2 + DEMO.f * q[0] / q[2], DEMO.H / 2 + DEMO.f * q[1] / q[2]];
}
// Hasáb lapjainak vetülete -> sziluett-maszk (unió több hasábra is).
function boxMask(cam, boxes) {
  const mask = new Uint8Array(DEMO.W * DEMO.H);
  for (const [cx, cy, cz, sx, sy, sz] of boxes) {
    const x = [cx - sx / 2, cx + sx / 2], y = [cy - sy / 2, cy + sy / 2], z = [cz, cz + sz];
    const v = [];
    for (const zz of z) for (const yy of y) for (const xx of x) v.push([xx, yy, zz]);
    const faces = [[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5],[0,1,3,2]];
    for (const f of faces) {
      const pts = f.map(i => project(cam, v[i]));
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(DEMO.W - 1, Math.ceil(Math.max(...xs)));
      const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(DEMO.H - 1, Math.ceil(Math.max(...ys)));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i], [xj, yj] = pts[j];
          if ((yi > yy) !== (yj > yy) && xx < (xj - xi) * (yy - yi) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) mask[yy * DEMO.W + xx] = 1;
      }
    }
  }
  return mask;
}
function discMask(cam, r, h) {
  const pts = [];
  for (const z of [0, h]) for (let a = 0; a < 64; a++) {
    const th = a / 64 * 2 * Math.PI;
    pts.push(project(cam, [r * Math.cos(th), r * Math.sin(th), z]));
  }
  // konvex burok
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const hull = [];
  for (const p of pts) { while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop(); hull.push(p); }
  const lower = hull.length;
  for (let i = pts.length - 2; i >= 0; i--) { const p = pts[i]; while (hull.length > lower && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop(); hull.push(p); }
  hull.pop();
  const mask = new Uint8Array(DEMO.W * DEMO.H);
  const xs = hull.map(p => p[0]), ys = hull.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(DEMO.W - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(DEMO.H - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let inside = true;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) { inside = false; break; }
    }
    if (inside) mask[y * DEMO.W + x] = 1;
  }
  return mask;
}

const SHAPES = [
  { name: 'lapos korong 55x15 mm (alapbeállítás)', opts: { roiR: 42, roiH: 60, grid: 96 },
    mask: cam => discMask(cam, 27.5, 15), trueVol: Math.PI * 27.5 ** 2 * 15 / 1000 },
  { name: 'magas torony 30x30x90 mm (alap magasság 60 kevés)', opts: { roiR: 42, roiH: 60, grid: 96 },
    mask: cam => boxMask(cam, [[0, 0, 0, 30, 30, 90]]), trueVol: 30 * 30 * 90 / 1000 },
  { name: 'L-alak homorú résszel (60x60 alapon, 35 magas)', opts: { roiR: 42, roiH: 60, grid: 96 },
    mask: cam => boxMask(cam, [[-15, 0, 0, 30, 60, 35], [15, -15, 0, 30, 30, 35]]),
    trueVol: (30 * 60 * 35 + 30 * 30 * 35) / 1000 },
  { name: 'részletgazdag halmozott hasábok (3 szint, eltolva)', opts: { roiR: 55, roiH: 60, grid: 96 },
    mask: cam => boxMask(cam, [[0, 0, 0, 70, 44, 16], [-8, 4, 16, 46, 34, 14], [6, -4, 30, 26, 24, 16]]),
    trueVol: (70 * 44 * 16 + 46 * 34 * 14 + 26 * 24 * 16) / 1000 },
  { name: 'széles lapos tárgy 100x70x20 mm (kis méret-beállítás, sugár 35 kevés)', opts: { roiR: 35, roiH: 60, grid: 96 },
    mask: cam => boxMask(cam, [[0, 0, 0, 100, 70, 20]]), trueVol: 100 * 70 * 20 / 1000 },
];

let ok = true;
for (const sh of SHAPES) {
  const res = await runPipeline({ cv, board, count: DEMO.views, getImage,
    opts: { ...sh.opts, ref }, maskFor: async i => sh.mask(demoCamera(i)) });
  const tris = res.mesh.indices.length / 3, size = res.stats.size_mm;
  const vol = Math.abs(res.stats.volume_mm3) / 1000;
  console.log(`\n=== ${sh.name} ===`);
  console.log(res.report.log.filter(l => /újrapróbálkozás/.test(l)).join('\n') || '(nem kellett újrapróbálkozás)');
  console.log(`${tris} háromszög, méret ${size.map(x => x.toFixed(1)).join(' x ')} mm, térfogat ${vol.toFixed(1)} cm3 (valódi ${sh.trueVol.toFixed(1)} cm3), ` +
    `próbálkozás: ${res.report.opts.attempts}, használt sugár/magasság: ${res.report.opts.usedRoiR}/${res.report.opts.usedRoiH} mm`);
  const good = tris >= 2000 && vol > sh.trueVol * 0.5 && vol < sh.trueVol * 2.2;
  console.log((good ? 'OK  ' : 'HIBA') + ' értelmes modell, térfogat a valódi 0,5–2,2-szerese között');
  if (!good) ok = false;
}
process.exit(ok ? 0 : 1);
