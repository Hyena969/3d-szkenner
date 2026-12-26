import fs from 'fs'; import { createRequire } from 'module'; import jpeg from 'jpeg-js';
import { MarkerDetector } from '../docs/js/pose.js';
const require = createRequire(import.meta.url);
let cv = require('@techstark/opencv-js');
if (cv instanceof Promise) cv = await cv; else if (cv.then) cv = await cv; else await new Promise(r => { cv.onRuntimeInitialized = r; });
const board = JSON.parse(fs.readFileSync('docs/board.json'));
const det = new MarkerDetector(cv, board);
for (const f of ['f000.jpg','f001.jpg','f002.jpg']) {
  const j = jpeg.decode(fs.readFileSync('out/synth/'+f), { useTArray: true, formatAsRGBA: true });
  const rgba = new cv.Mat(j.height, j.width, cv.CV_8UC4); rgba.data.set(j.data);
  const gray = new cv.Mat(); cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const corners = new cv.MatVector(), ids = new cv.Mat(), rej = new cv.MatVector();
  det.det.detectMarkers(gray, corners, ids, rej);
  console.log(f, 'raw ids rows', ids.rows, 'cols', ids.cols, 'type', ids.type(), 'rejected', rej.size(), 'layoutHits', det.detect(gray).length);
  if (ids.rows) console.log(' first ids', Array.from(ids.data32S).slice(0,10).join(','), 'corner0', Array.from(corners.get(0).data32F).map(x=>x.toFixed(1)).join(','));
}
console.log('consts', cv.DICT_4X4_100, cv.SOLVEPNP_IPPE, cv.SOLVEPNP_ITERATIVE, cv.GC_INIT_WITH_MASK);
