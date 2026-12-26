// A teljes feldolgozás: felvételek -> marker-póz -> fókusz -> sziluettek -> faragás -> háló -> szín.
import { MarkerDetector, solvePose, calibrateFocal } from './pose.js';
import { segmentView } from './segment.js';
import { makeGrid, carve, insideList } from './carve.js';
import { surfaceNets, taubinSmooth, vertexNormals, meshStats } from './mesh.js';
import { colorVertices } from './color.js';
import { camCenter } from './geom.js';
import { makeRef } from './reference.js';

function toMat(cv, img) { const m = new cv.Mat(img.height, img.width, cv.CV_8UC4); m.data.set(img.data); return m; }

export async function runPipeline({ cv, board, count, getImage, opts = {}, onProgress = () => {}, keepDebug = false, maskFor = null }) {
  const o = { roiR: 42, roiH: 60, grid: 128, markerScale: 1, minMarkers: 6, maxRms: 3.0, smooth: 8, fixedF: null, refine: false, ref: null, ...opts };
  const det = new MarkerDetector(cv, board), layout = det.layout;
  const refObj = o.ref ? makeRef(cv, o.ref, board) : null;
  const t0 = Date.now(), log = [];
  const say = m => { log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`); };
  // Képenkénti diagnosztika a felületnek: miért fogadtunk el / utasítottunk el egy képet.
  const diag = [];
  let debugViews = [];
  const fail = msg => { const e = new Error(msg); e.log = log; e.diag = diag; e.debugViews = debugViews; throw e; };

  // 1) markerek keresése minden képen
  const dets = []; let W = 0, H = 0;
  for (let i = 0; i < count; i++) {
    const img = await getImage(i); W = img.width; H = img.height;
    const rgba = toMat(cv, img), gray = new cv.Mat();
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    const found = det.detect(gray);
    dets.push(found);
    // élesség-becslés: átlagos vízszintes gradiens mintavételezve (homályos képnél alacsony)
    let grad = 0, gn = 0; const gd = gray.data;
    for (let y = 4; y < img.height - 4; y += 4) for (let x = 4; x < img.width - 5; x += 4) { grad += Math.abs(gd[y * img.width + x + 1] - gd[y * img.width + x]); gn++; }
    diag.push({ index: i, markers: found.length, sharp: gn ? +(grad / gn).toFixed(2) : 0, status: 'függőben', reason: '' });
    rgba.delete(); gray.delete();
    onProgress('detect', (i + 1) / count);
  }
  say(`markerek: ${dets.map(d => d.length).join(',')}`);

  // 2) fókusz
  let calib = null, f = o.fixedF;
  if (!f) {
    calib = calibrateFocal(cv, layout, dets, W, H, o.markerScale);
    if (!calib) { for (const d of diag) if (d.status === 'függőben') { d.status = 'elutasítva'; d.reason = d.markers < 6 ? `csak ${d.markers} jelölő látszik (legalább 6 kell)` : 'nem elég ilyen kép a kalibrációhoz'; } fail('Nincs elég felvétel, amin legalább 6 jelölő látszik. Vedd közelebbről / más szögből, és a lap legyen jól megvilágítva.'); }
    f = calib.f;
  }
  const K = { f, cx: W / 2, cy: H / 2 };
  say(`fókusz: ${f.toFixed(1)} px (HFOV ${(2 * Math.atan(W / 2 / f) * 180 / Math.PI).toFixed(1)}°), visszavetítési hiba ${calib ? calib.rms.toFixed(2) : '-'} px`);

  // 3) kamerapózok
  const frames = [];
  for (let i = 0; i < count; i++) {
    if (dets[i].length < o.minMarkers) { diag[i].status = 'elutasítva'; diag[i].reason = `csak ${dets[i].length} jelölő látszik (legalább ${o.minMarkers} kell)`; continue; }
    const pose = solvePose(cv, layout, dets[i], K, o.markerScale);
    if (!pose) { diag[i].status = 'elutasítva'; diag[i].reason = 'a kamera helyzete nem számolható ebből a képből'; }
    else if (pose.rms > o.maxRms) { diag[i].status = 'elutasítva'; diag[i].reason = `pontatlan jelölő-illesztés (hiba ${pose.rms.toFixed(1)} px) – homályos vagy gyűrött lap`; diag[i].rms = +pose.rms.toFixed(2); }
    else { diag[i].rms = +pose.rms.toFixed(2); frames.push({ index: i, pose, dets: dets[i] }); }
  }
  say(`használható póz: ${frames.length}/${count}`);
  if (frames.length < 8) fail(`Csak ${frames.length} használható felvétel van (legalább 8 kell). Több szögből, élesebben fotózz.`);

  // lefedettség (azimut 12 sáv)
  const bins = new Array(12).fill(0);
  for (const fr of frames) { const c = camCenter(fr.pose); const a = (Math.atan2(c[1], c[0]) + Math.PI) / (2 * Math.PI); bins[Math.min(11, Math.floor(a * 12))]++; }
  const coverage = bins.filter(b => b > 0).length / 12;

  // 4) sziluettek (1. kör: GrabCut a lap-geometria előzetesével), majd 2. kör: a 3D burok vetületével finomítva
  const segmentAll = async (prior, tag) => {
    const out = [];
    for (let n = 0; n < frames.length; n++) {
      const fr = frames[n], img = await getImage(fr.index), rgba = toMat(cv, img);
      const crop = segmentView(cv, rgba, W, H, fr.pose, K, fr.dets, layout, { R: o.roiR, H: o.roiH }, o.markerScale, maskFor ? await maskFor(fr.index) : null, prior, refObj);
      rgba.delete();
      if (!crop) { diag[fr.index].status = 'elutasítva'; diag[fr.index].reason = 'a tárgy területe nem vágható ki ebből a nézetből'; }
      else {
        let area = 0; for (let i = 0; i < crop.mask.length; i++) area += crop.mask[i];
        crop.fgFrac = area / crop.mask.length;
        diag[fr.index].fgFrac = +crop.fgFrac.toFixed(3);
        if (crop.fgFrac <= 0.004) { diag[fr.index].status = 'elutasítva'; diag[fr.index].reason = 'üres körvonal: a tárgy nem különül el a laptól (szín/fény/árnyék)'; }
        else if (crop.fgFrac >= 0.9) { diag[fr.index].status = 'elutasítva'; diag[fr.index].reason = 'a körvonal az egész területet kitölti – valószínűleg árnyék vagy túl nagy tárgy'; }
        else { diag[fr.index].status = 'elfogadva'; diag[fr.index].reason = ''; out.push({ index: fr.index, pose: fr.pose, K, W, H, crop, dets: fr.dets }); }
      }
      onProgress(tag, (n + 1) / frames.length);
    }
    return out;
  };
  let views = await segmentAll(null, 'segment');
  debugViews = views;
  say(`sziluett 1. kör: ${views.length}/${frames.length} nézet`);
  if (views.length < 8) fail('A tárgy körvonalát nem sikerült megbízhatóan kinyerni. Tegyél a lapra egyszínű, a háttértől eltérő színű tárgyat, jó fényben.');
  if (o.refine && !maskFor) {
    const g0 = makeGrid(o.roiR, o.roiH, 64), f0 = carve(views, g0);
    const prior = { inside: insideList(f0, g0), grid: g0 };
    const v2 = await segmentAll(prior, 'refine');
    if (v2.length >= 8) views = v2;
    say(`sziluett 2. kör: ${views.length} nézet`);
  }

  // 5) faragás + háló
  const grid = makeGrid(o.roiR, o.roiH, o.grid);
  const field = carve(views, grid, p => onProgress('carve', p));
  say(`faragás kész (rács ${grid.nx}x${grid.ny}x${grid.nz})`);
  const mesh = surfaceNets(field, grid, 0);
  if (!mesh.indices.length) fail('Üres modell lett. Ellenőrizd a tárgy méretét/magasságát a beállításokban.');
  taubinSmooth(mesh, o.smooth); vertexNormals(mesh);
  say(`háló: ${mesh.positions.length / 3} csúcs, ${mesh.indices.length / 3} háromszög`);

  // 6) színek
  await colorVertices(mesh, views, getImage, p => onProgress('color', p));
  say('színezés kész');
  const stats = meshStats(mesh);
  const out = { mesh, stats, grid, field, report: { f, hfov: 2 * Math.atan(W / 2 / f) * 180 / Math.PI, calib, framesTotal: count, framesPosed: frames.length, views: views.length, coverage, log, diag } };
  out.debugViews = views;
  if (keepDebug) out.debug = { views, dets, frames };
  return out;
}
