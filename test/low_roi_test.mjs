// v2.2 teszt: túl kicsi magasság-beállítás (roiH=15, a demó-tárgy 42 mm magas).
// A régi kód ilyenkor morzsa/üres modellt adott sikernek; az újnak észlelnie kell
// (maszk a ROI tetejét érinti / morzsa-modell), és nagyobb térfogattal újrapróbálnia.
// Használat: node test/low_roi_test.mjs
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

async function run(name, opts) {
  const t0 = Date.now();
  const res = await runPipeline({ cv, board, count: DEMO.views, getImage, opts: { ...opts, ref } });
  console.log(`\n=== ${name} ===`);
  console.log(res.report.log.filter(l => /sziluett|háló|újrapróbálkozás/.test(l)).join('\n'));
  console.log(`eredmény: ${res.mesh.positions.length / 3} csúcs, ${res.mesh.indices.length / 3} háromszög, ` +
    `méret ${res.stats.size_mm.map(x => x.toFixed(1)).join(' x ')} mm, térfogat ${(Math.abs(res.stats.volume_mm3) / 1000).toFixed(1)} cm3`);
  console.log(`használt térfogat: sugár ${res.report.opts.usedRoiR} mm, magasság ${res.report.opts.usedRoiH} mm, próbálkozás: ${res.report.opts.attempts}`);
  console.log(`figyelmeztetések: ${res.report.warnings.join(' | ') || 'nincs'}`);
  console.log(`idő: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return res;
}

// Szigetelőszalag-tekercs-szerű korong sziluettje: 55 mm átmérő, 15 mm magas.
// (Az üreges közepet a visual hull kitölti – ismert korlát, nem hiba.)
function discMask(i) {
  const cam = demoCamera(i), pts = [];
  for (const z of [0, 15]) for (let a = 0; a < 64; a++) {
    const th = a / 64 * 2 * Math.PI, p = [27.5 * Math.cos(th), 27.5 * Math.sin(th), z];
    const q = cam.R.map((r, k) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + cam.t[k]);
    pts.push([DEMO.W / 2 + DEMO.f * q[0] / q[2], DEMO.H / 2 + DEMO.f * q[1] / q[2]]);
  }
  // konvex burok (monotone chain)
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
async function runMask(name, opts, maskFor) {
  const res = await runPipeline({ cv, board, count: DEMO.views, getImage, opts: { ...opts, ref }, maskFor });
  console.log(`\n=== ${name} ===`);
  console.log(res.report.log.filter(l => /sziluett|háló|újrapróbálkozás/.test(l)).join('\n'));
  console.log(`eredmény: ${res.mesh.indices.length / 3} háromszög, méret ${res.stats.size_mm.map(x => x.toFixed(1)).join(' x ')} mm, ` +
    `térfogat ${(Math.abs(res.stats.volume_mm3) / 1000).toFixed(1)} cm3, próbálkozás: ${res.report.opts.attempts}, használt magasság: ${res.report.opts.usedRoiH} mm`);
  return res;
}
const tapeDefault = await runMask('szigetelőszalag-korong, alapbeállítás (sugár 42, magasság 60, Gyors rács 96)',
  { roiR: 42, roiH: 60, grid: 96 }, async i => discMask(i));
const tapeStored = await runMask('szigetelőszalag-korong, mentett rossz beállítás (sugár 55, magasság 15, Gyors rács 96)',
  { roiR: 55, roiH: 15, grid: 96 }, async i => discMask(i));

const clean = await run('tiszta demó, helyes magasság (60 mm)', { roiR: 55, roiH: 60, grid: 96 });
const low = await run('túl kicsi magasság (15 mm) – automatikus újrapróbálkozás kell', { roiR: 55, roiH: 15, grid: 96 });

let ok = true;
const check = (cond, msg) => { console.log((cond ? 'OK  ' : 'HIBA') + ' ' + msg); if (!cond) ok = false; };
check(clean.mesh.indices.length / 3 >= 5000, 'tiszta demó értelmes modell');
check(clean.report.opts.attempts === 1, 'tiszta demónál nincs felesleges újrapróbálkozás');
check(low.report.opts.attempts >= 2, 'alacsony ROI-nál volt újrapróbálkozás');
check(low.report.opts.usedRoiH >= 60, 'a használt magasság legalább 60 mm');
check(low.mesh.indices.length / 3 >= 5000, 'alacsony ROI-ból is értelmes modell lett');
check(low.stats.size_mm[2] >= 25, 'a modell magassága legalább 25 mm (nem lapos morzsa)');
check(tapeDefault.mesh.indices.length / 3 >= 2000, 'korong alapbeállítással értelmes modell');
check(tapeDefault.stats.size_mm[2] >= 10 && tapeDefault.stats.size_mm[2] <= 35, 'korong magassága értelmes tartományban (visual hull alacsony nézetek nélkül túlbecsüli: mért ' + tapeDefault.stats.size_mm[2].toFixed(1) + ' mm a valódi 15 helyett)');
check(Math.max(tapeDefault.stats.size_mm[0], tapeDefault.stats.size_mm[1]) >= 45, 'korong átmérője kb. 55 mm');
check(tapeStored.mesh.indices.length / 3 >= 2000, 'korong mentett rossz beállításból is értelmes modell (automatikus újrapróbálkozás)');
process.exit(ok ? 0 : 1);
