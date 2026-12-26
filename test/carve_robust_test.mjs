// Robusztus faragás tesztje (v2.1): tiszta demó + rontott maszkok.
// A rontott esetben minden 3. nézet maszkja el van tolva (mint egy hibás
// GrabCut árnyékkal): a régi szabály (1 ellentmondó nézet engedve) üres vagy
// majdnem üres modellt ad, az új küszöb-visszalépésnek modellt kell adnia.
//
// Használat: node test/carve_robust_test.mjs
// A függőségek a szomszédos v1 mappa node_modules-ából jönnek.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { DEMO, renderDemoView } from '../docs/js/demo.js';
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
const opts = { roiR: 55, roiH: 60, grid: 96, ref: parsePGM(fs.readFileSync(path.join(root, 'docs/board_ref.pgm'))) };

function shiftMask(mask, dx, dy) {
  const out = new Uint8Array(DEMO.W * DEMO.H);
  for (let y = 0; y < DEMO.H; y++) for (let x = 0; x < DEMO.W; x++) {
    if (!mask[y * DEMO.W + x]) continue;
    const X = x + dx, Y = y + dy;
    if (X >= 0 && Y >= 0 && X < DEMO.W && Y < DEMO.H) out[Y * DEMO.W + X] = 1;
  }
  return out;
}
function shrinkMask(mask, k) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < DEMO.H; y++) for (let x = 0; x < DEMO.W; x++) if (mask[y * DEMO.W + x]) { sx += x; sy += y; n++; }
  const cx = sx / n, cy = sy / n, out = new Uint8Array(DEMO.W * DEMO.H);
  for (let y = 0; y < DEMO.H; y++) for (let x = 0; x < DEMO.W; x++) {
    const X = Math.round(cx + (x - cx) / k), Y = Math.round(cy + (y - cy) / k);
    if (X >= 0 && Y >= 0 && X < DEMO.W && Y < DEMO.H && mask[Y * DEMO.W + X]) out[y * DEMO.W + x] = 1;
  }
  return out;
}

async function run(name, maskFor) {
  const t0 = Date.now();
  try {
    const res = await runPipeline({ cv, board, count: DEMO.views, getImage, opts, maskFor });
    const c = res.report.carve;
    console.log(`\n=== ${name} ===`);
    console.log(res.report.log.filter(l => l.includes('faragás')).join('\n'));
    console.log(`szint: ${c.level}, allow: ${c.allow}, bias: ${c.biasMm} mm, belső voxel: ${c.insideVoxels}, eldobott nézet: ${c.dropped.length}`);
    console.log(`háló: ${res.mesh.positions.length / 3} csúcs, ${res.mesh.indices.length / 3} háromszög, ` +
      `méret ${res.stats.size_mm.map(x => x.toFixed(1)).join(' x ')} mm, térfogat ${(res.stats.volume_mm3 / 1000).toFixed(1)} cm3`);
    console.log(`figyelmeztetések: ${res.report.warnings.join(' | ') || 'nincs'}`);
    console.log(`idő: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return res;
  } catch (e) {
    console.log(`\n=== ${name} ===\nHIBA: ${e.message}`);
    console.log((e.log || []).filter(l => l.includes('faragás')).join('\n'));
    return null;
  }
}

const clean = await run('tiszta demó (GrabCut)', null);
const bad = await run('rontott maszkok: minden 3. nézet eltolva (+70,-40 px)',
  async i => (i % 3 === 0 ? shiftMask(views[i].mask, 70, -40) : views[i].mask));
const shrunk = await run('rendszeresen szűk maszkok: minden maszk 0,78x-ra zsugorítva',
  async i => shrinkMask(views[i].mask, 0.78));

const hard = await run('kemény eset: minden 2. maszk más irányba eltolva, a többi zsugorítva',
  async i => (i % 2 === 0
    ? shiftMask(views[i].mask, [70, -80, 50, -60][(i / 2) % 4], [-40, 30, 60, -50][(i / 2) % 4])
    : shrinkMask(views[i].mask, 0.85)));

console.log('\n=== ÖSSZEGZÉS ===');
console.log(`tiszta: ${clean ? clean.mesh.indices.length / 3 + ' háromszög' : 'HIBA'}`);
console.log(`rontott: ${bad ? bad.mesh.indices.length / 3 + ' háromszög, régi szabály (allow=1) belső voxel: ' + bad.report.carve.table[0].inside : 'HIBA'}`);
console.log(`zsugorított: ${shrunk ? shrunk.mesh.indices.length / 3 + ' háromszög' : 'HIBA'}`);
console.log(`kemény: ${hard ? hard.mesh.indices.length / 3 + ' háromszög, szint: ' + hard.report.carve.level : 'HIBA'}`);
if (!clean || !bad || !shrunk || !hard) process.exit(1);
