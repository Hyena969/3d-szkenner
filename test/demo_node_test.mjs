// A beépített demó Node-os tesztje: ugyanazzal a renderelővel (docs/js/demo.js)
// generál 18 szintetikus képet (960x720, f=788), mint a böngészős demó, majd
// lefuttatja rajtuk a v2 pipeline-t, és kiírja a fő számokat.
// A függőségek (jpeg-js, pngjs, opencv) a szomszédos v1 mappa node_modules-ából jönnek.
//
// Használat: node test/demo_node_test.mjs [kimeneti-mappa]
// Kimeneti mappa nélkül ideiglenes mappába dolgozik (az útvonalat kiírja).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { DEMO, renderDemoView } from '../docs/js/demo.js';
import { runPipeline } from '../docs/js/pipeline.js';
import { parsePGM } from '../docs/js/reference.js';
import { camCenter } from '../docs/js/geom.js';

const require = createRequire(import.meta.url);
const jpeg = require('../../v1/node_modules/jpeg-js');
const { PNG } = require('../../v1/node_modules/pngjs');
let cv = require('../../v1/node_modules/@techstark/opencv-js');
if (cv && typeof cv.then === 'function') cv = await cv;
else if (!cv.Mat) await new Promise(r => { cv.onRuntimeInitialized = r; });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'scan3d-demo-'));
fs.mkdirSync(out, { recursive: true });
console.log('kimeneti mappa:', out);

const board = JSON.parse(fs.readFileSync(path.join(root, 'docs/board.json'), 'utf8'));

// ---------- 1) demó-képek generálása (a böngészős demóval azonos renderelő) ----------
const tGen = Date.now();
const png = PNG.sync.read(fs.readFileSync(path.join(root, 'docs/board_a4.png')));
const sheet = { data: png.data, width: png.width, height: png.height, pxPerMm: board.pxPerMm };
console.log(`lap-textúra: ${png.width}x${png.height}, ${board.pxPerMm} képpont/mm`);

const frames = [];
for (let i = 0; i < DEMO.views; i++) {
  const view = renderDemoView(sheet, i, true); // GT-maszkkal
  const name = `f${String(i).padStart(3, '0')}.jpg`;
  fs.writeFileSync(path.join(out, name),
    jpeg.encode({ data: Buffer.from(view.data), width: DEMO.W, height: DEMO.H }, 92).data);
  fs.writeFileSync(path.join(out, `m${String(i).padStart(3, '0')}.pgm`),
    Buffer.concat([Buffer.from(`P5 ${DEMO.W} ${DEMO.H} 255\n`), Buffer.from(view.mask)]));
  frames.push({
    file: name,
    R: view.cam.R.flat(), t: view.cam.t, C: view.cam.C,
    azDeg: view.cam.azDeg, elDeg: view.cam.elDeg,
  });
}
const truth = { W: DEMO.W, H: DEMO.H, f: DEMO.f, frames };
fs.writeFileSync(path.join(out, 'truth.json'), JSON.stringify(truth));
const genS = (Date.now() - tGen) / 1000;
console.log(`generálás: ${DEMO.views} kép ${DEMO.W}x${DEMO.H}, f=${DEMO.f}, ${genS.toFixed(1)} s`);

// ---------- 2) pipeline a generált képeken ----------
const getImage = async i => {
  const j = jpeg.decode(fs.readFileSync(path.join(out, frames[i].file)),
    { useTArray: true, formatAsRGBA: true });
  return { data: j.data, width: j.width, height: j.height };
};
const opts = {
  roiR: 55, roiH: 60, grid: 96,
  ref: parsePGM(fs.readFileSync(path.join(root, 'docs/board_ref.pgm'))),
};
const tPipe = Date.now();
let res;
try {
  res = await runPipeline({
    cv, board, count: frames.length, getImage, opts, keepDebug: true,
    onProgress: (tag, frac) => process.stdout.write(`\r${tag} ${Math.round(frac * 100)}%   `),
  });
} catch (e) {
  console.log('\nPIPELINE HIBA:', e && e.message ? e.message : e);
  if (e && e.stack) console.log(e.stack);
  process.exit(1);
}
const pipeS = (Date.now() - tPipe) / 1000;
console.log('\n' + res.report.log.join('\n'));

// ---------- 3) számok ----------
const markers = res.debug.dets.map(d => d.length);
console.log(`marker/kép: ${markers.join(',')} (min ${Math.min(...markers)}, max ${Math.max(...markers)})`);
console.log(`használható póz: ${res.report.framesPosed}/${res.report.framesTotal}, sziluett-nézet: ${res.report.views}, lefedettség: ${Math.round(res.report.coverage * 100)}%`);
console.log(`fókusz: becsült ${res.report.f.toFixed(1)} px, valódi ${truth.f} px, hiba ${(res.report.f - truth.f).toFixed(1)} px (${((res.report.f / truth.f - 1) * 100).toFixed(2)}%)`);

// kamera-középpont hibája a valódi kamerákhoz képest
const errs = res.debug.frames.map(fr => {
  const c = camCenter(fr.pose), g = frames[fr.index].C;
  return Math.hypot(c[0] - g[0], c[1] - g[1], c[2] - g[2]);
}).sort((a, b) => a - b);
console.log(`kamera-középpont hiba: medián ${errs[errs.length >> 1].toFixed(2)} mm, max ${errs[errs.length - 1].toFixed(2)} mm`);

// sziluett-IoU a GT-maszkokhoz képest
const ious = [];
for (const v of res.debug.views) {
  const b = fs.readFileSync(path.join(out, `m${String(v.index).padStart(3, '0')}.pgm`));
  const gt = b.subarray(b.indexOf(10) + 1), c = v.crop;
  let inter = 0, uni = 0;
  for (let y = 0; y < v.H; y++) for (let x = 0; x < v.W; x++) {
    const cx = Math.round((x - c.x0) * c.s), cy = Math.round((y - c.y0) * c.s);
    const p = (cx >= 0 && cy >= 0 && cx < c.cw && cy < c.ch) ? c.mask[cy * c.cw + cx] : 0;
    const g = gt[y * v.W + x] ? 1 : 0;
    if (p && g) inter++;
    if (p || g) uni++;
  }
  ious.push(inter / uni);
}
ious.sort((a, b) => a - b);
console.log(`sziluett-IoU: medián ${ious[ious.length >> 1].toFixed(3)}, legrosszabb ${ious[0].toFixed(3)}`);

const st = res.stats;
console.log(`háló: ${res.mesh.positions.length / 3} csúcs, ${res.mesh.indices.length / 3} háromszög`);
console.log(`méret: ${st.size_mm.map(x => x.toFixed(1)).join(' x ')} mm (várt kb. 72 x 38 x 42), ` +
  `térfogat ${(st.volume_mm3 / 1000).toFixed(1)} cm3 (várt kb. ${(72 * 38 * 24 + 38 * 34 * 18) / 1000} cm3)`);
console.log(`futásidő: generálás ${genS.toFixed(1)} s + pipeline ${pipeS.toFixed(1)} s = ${(genS + pipeS).toFixed(1)} s`);
