import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import jpeg from 'jpeg-js';
import { runPipeline } from '../docs/js/pipeline.js';
import { toGLB, toOBJ, toSTL, toPLY } from '../docs/js/export.js';
import { camCenter } from '../docs/js/geom.js';
const require = createRequire(import.meta.url);
let cv = require('@techstark/opencv-js');
if (cv instanceof Promise) cv = await cv; else if (cv.then) cv = await cv; else await new Promise(r => { cv.onRuntimeInitialized = r; });
const dir = process.argv[2] || 'out/synth', outDir = process.argv[3] || 'out/run';
fs.mkdirSync(outDir, { recursive: true });
const board = JSON.parse(fs.readFileSync('docs/board.json'));
const truth = JSON.parse(fs.readFileSync(path.join(dir, 'truth.json')));
const files = truth.frames.map(f => f.file);
const getImage = async i => { const j = jpeg.decode(fs.readFileSync(path.join(dir, files[i])), { useTArray: true, formatAsRGBA: true }); return { data: j.data, width: j.width, height: j.height }; };
const opts = JSON.parse(process.argv[4] || '{}');
import { parsePGM } from '../docs/js/reference.js';
if (opts.useRef !== false) opts.ref = parsePGM(fs.readFileSync('docs/board_ref.pgm'));
const useGT = process.argv[5] === 'gt';
const readPGM = i => { const b = fs.readFileSync(path.join(dir, `m${String(i).padStart(3, '0')}.pgm`)); const nl = b.indexOf(10) + 1; return b.subarray(nl); };
const t0 = Date.now();
const res = await runPipeline({ cv, board, count: files.length, getImage, opts, keepDebug: true, onProgress: () => {}, maskFor: useGT ? async i => readPGM(i) : null });
console.log(res.report.log.join('\n'));
console.log('össz idő', ((Date.now() - t0) / 1000).toFixed(1), 's');
// póz-pontosság az igazi kamerákhoz képest
let errs = [];
for (const fr of res.debug.frames) { const c = camCenter(fr.pose), g = truth.frames[fr.index].C; errs.push(Math.hypot(c[0] - g[0], c[1] - g[1], c[2] - g[2])); }
errs.sort((a, b) => a - b);
console.log(`fókusz: becsült ${res.report.f.toFixed(1)} vs igazi ${truth.f}; kamera-középpont hiba mm: medián ${errs[errs.length >> 1].toFixed(2)}, max ${errs[errs.length - 1].toFixed(2)}`);
console.log('statisztika', JSON.stringify({ ...res.stats, min: res.stats.min.map(x => +x.toFixed(1)), max: res.stats.max.map(x => +x.toFixed(1)), size_mm: res.stats.size_mm.map(x => +x.toFixed(1)), volume_mm3: Math.round(res.stats.volume_mm3), area_mm2: Math.round(res.stats.area_mm2) }));
fs.writeFileSync(path.join(outDir, 'model.glb'), toGLB(res.mesh));
fs.writeFileSync(path.join(outDir, 'model.obj'), toOBJ(res.mesh));
fs.writeFileSync(path.join(outDir, 'model.stl'), toSTL(res.mesh));
fs.writeFileSync(path.join(outDir, 'model.ply'), toPLY(res.mesh));
// a rács és mező a Python-összehasonlításhoz
fs.writeFileSync(path.join(outDir, 'field.bin'), Buffer.from(res.field.buffer));
fs.writeFileSync(path.join(outDir, 'grid.json'), JSON.stringify(res.grid));
// sziluett-pontosság a valódi maszkokhoz képest (a kivágott területen belül)
{ const ious = [];
  for (const v of res.debug.views) { const gt = readPGM(v.index), c = v.crop; let inter = 0, uni = 0;
    for (let y = 0; y < v.H; y++) for (let x = 0; x < v.W; x++) { const cx = Math.round((x - c.x0) * c.s), cy = Math.round((y - c.y0) * c.s); const p = (cx >= 0 && cy >= 0 && cx < c.cw && cy < c.ch) ? c.mask[cy * c.cw + cx] : 0; const g = gt[y * v.W + x] ? 1 : 0; if (p && g) inter++; if (p || g) uni++; }
    ious.push(inter / uni); v.iou = inter / uni; }
  console.log('legrosszabb nézetek:', res.debug.views.map(v => [v.index, +v.iou.toFixed(3)]).sort((a, b) => a[1] - b[1]).slice(0, 8).map(x => x.join(':')).join(' '));
  ious.sort((a, b) => a - b); console.log(`sziluett-IoU: medián ${ious[ious.length >> 1].toFixed(3)}, legrosszabb ${ious[0].toFixed(3)}, 10% ${ious[Math.floor(ious.length * 0.1)].toFixed(3)}`); }
for (const v of res.debug.views.slice(0, 40).filter(v => v.iou < 0.9 || v.index % 13 === 0)) { const c = v.crop, full = Buffer.alloc(v.W * v.H);
  for (let y = 0; y < v.H; y++) for (let x = 0; x < v.W; x++) { const cx = Math.round((x - c.x0) * c.s), cy = Math.round((y - c.y0) * c.s); if (cx >= 0 && cy >= 0 && cx < c.cw && cy < c.ch && c.mask[cy * c.cw + cx]) full[y * v.W + x] = 255; }
  fs.writeFileSync(path.join(outDir, `pred${String(v.index).padStart(3, '0')}.pgm`), Buffer.concat([Buffer.from(`P5 ${v.W} ${v.H} 255\n`), full])); }
// debug: sziluett-maszkok kis képként (PGM)
const v = res.debug.views[0]; fs.writeFileSync(path.join(outDir, 'mask0.pgm'), Buffer.concat([Buffer.from(`P5 ${v.crop.cw} ${v.crop.ch} 255\n`), Buffer.from(v.crop.mask.map(x => x * 255))]));
// irányított élek ellenőrzése (zárt, konzisztens háló?)
const I = res.mesh.indices, seen = new Map(); let dup = 0;
for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3], key = a * 4294967296 + b; if (seen.has(key)) dup++; seen.set(key, 1); }
let open = 0; for (const key of seen.keys()) { const a = Math.floor(key / 4294967296), b = key % 4294967296; if (!seen.has(b * 4294967296 + a)) open++; }
console.log(`élek: azonos irányú duplikátum ${dup}, nyitott él ${open}`);
