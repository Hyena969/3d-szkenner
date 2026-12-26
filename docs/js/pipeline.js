// A teljes feldolgozás: felvételek -> marker-póz -> fókusz -> sziluettek -> faragás -> háló -> szín.
import { MarkerDetector, solvePose, calibrateFocal } from './pose.js';
import { segmentView } from './segment.js';
import { makeGrid, carve, carveDetailed, insideList } from './carve.js';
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
  say(`beállítások: kép ${W}x${H}, méret sugár ${o.roiR} mm, magasság ${o.roiH} mm, rács ${o.grid}, nyomtatási méretarány ${o.markerScale}`);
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
  const segmentAll = async (prior, tag, roi = roi) => {
    const out = [];
    for (let n = 0; n < frames.length; n++) {
      const fr = frames[n], img = await getImage(fr.index), rgba = toMat(cv, img);
      const crop = segmentView(cv, rgba, W, H, fr.pose, K, fr.dets, layout, roi, o.markerScale, maskFor ? await maskFor(fr.index) : null, prior, refObj);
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
  // Egy teljes próbálkozás adott ROI-val (sugár + magasság): sziluettek + faragás + háló.
  // v2.2: ha a beállított magasság/sugár túl kicsi, a maszkok a ROI szélét érintik,
  // a faragás pedig morzsát ad (Gábor 2. próbája: 55 csúcs, 100 háromszög, 41x17x1,5 mm).
  // Ilyenkor automatikusan nagyobb térfogattal újrapróbáljuk, naplózva.
  const assess = (mesh, stats) => {
    const tris = mesh.indices.length / 3, size = stats.size_mm, vol = Math.abs(stats.volume_mm3);
    const meaningful = tris >= 500 && vol >= 50 && Math.min(...size) >= 2;
    return { tris, size, vol, meaningful, score: tris + Math.min(vol, 20000) / 10 };
  };
  const attempt = async (roiR, roiH, label) => {
    const vs = await segmentAll(null, 'segment', { R: roiR, H: roiH });
    debugViews = vs;
    const touchTopFrac = vs.length ? vs.filter(v => v.crop.touchTop).length / vs.length : 0;
    const touchSideFrac = vs.length ? vs.filter(v => v.crop.touchSide).length / vs.length : 0;
    say(`sziluett (${label}, sugár ${roiR} mm, magasság ${roiH} mm): ${vs.length}/${frames.length} nézet, ` +
        `maszk a ROI tetejét érinti: ${Math.round(touchTopFrac * 100)}%, oldalát: ${Math.round(touchSideFrac * 100)}%`);
    if (vs.length < 8) return { views: vs, roiR, roiH, touchTopFrac, touchSideFrac, mesh: null, stats: null, carveStats: null, grid: null, field: null, verdict: null };
    const grid = makeGrid(roiR, roiH, o.grid);
    const carved = carveDetailed(vs, grid, p2 => onProgress('carve', p2));
    for (const line of carved.stats.log) say(line);
    say(`faragás kész (rács ${grid.nx}x${grid.ny}x${grid.nz}, szint: ${carved.stats.level}, ` +
        `${carved.stats.allow} ellentmondó nézet engedve${carved.stats.biasMm ? `, +${carved.stats.biasMm} mm tágítás` : ''}, ` +
        `${carved.stats.insideVoxels} belső voxel, ${carved.stats.viewsUsed}/${carved.stats.viewsTotal} nézet)`);
    const mesh = surfaceNets(carved.field, grid, 0);
    let stats = null, verdict = null;
    if (mesh.indices.length) {
      taubinSmooth(mesh, o.smooth); vertexNormals(mesh);
      stats = meshStats(mesh); verdict = assess(mesh, stats);
      say(`háló (${label}): ${mesh.positions.length / 3} csúcs, ${mesh.indices.length / 3} háromszög, ` +
          `méret ${stats.size_mm.map(x => x.toFixed(1)).join(' x ')} mm, térfogat ${(Math.abs(stats.volume_mm3) / 1000).toFixed(2)} cm3, ` +
          (verdict.meaningful ? 'értelmes modell' : 'MORZSA – nem értelmes modell'));
    } else say(`háló (${label}): üres`);
    return { views: vs, roiR, roiH, touchTopFrac, touchSideFrac, mesh, stats, carveStats: carved.stats, grid, field: carved.field, verdict };
  };

  const attempts = [];
  let cur = await attempt(o.roiR, o.roiH, 'beállított méret');
  attempts.push(cur);
  if (cur.views.length < 8) fail('A tárgy körvonalát nem sikerült megbízhatóan kinyerni. Tegyél a lapra egyszínű, a háttértől eltérő színű tárgyat, jó fényben.');
  const autoWarnings = [];
  // Újrapróbálkozások, ha a maszk csonka (ROI-szél érintése) vagy a modell morzsa.
  for (let round = 0; round < 4; round++) {
    // A modell magassága a ROI-plafonhoz ér: a tárgy teteje valószínűleg le van vágva,
    // akkor is, ha a maszkok csak kevés nézetben érintik a ROI tetejét (magas kameraszögnél
    // a tárgy teteje a ROI-vetületen belülre eshet).
    const cappedH = !!(cur.stats && cur.stats.size_mm[2] >= cur.roiH * 0.95);
    const cappedR = !!(cur.stats && Math.max(cur.stats.size_mm[0], cur.stats.size_mm[1]) >= cur.roiR * 1.7);
    const needH = cur.touchTopFrac >= 0.15 || cappedH || !(cur.verdict && cur.verdict.meaningful);
    const needR = cur.touchSideFrac >= 0.3 || cappedR;
    if (!needH && !needR) break;
    let nextH = cur.roiH, nextR = cur.roiR;
    if (needH) nextH = [60, 90, 120].find(h => h > cur.roiH + 5) ?? cur.roiH;
    if (needR) nextR = Math.min(70, cur.roiR + 18);
    if (nextH === cur.roiH && nextR === cur.roiR) break;
    say(`automatikus újrapróbálkozás nagyobb térfogattal: sugár ${cur.roiR} -> ${nextR} mm, magasság ${cur.roiH} -> ${nextH} mm ` +
        `(ok: ${cur.touchTopFrac >= 0.15 ? 'a maszkok a ROI tetejét érintik, ' : ''}${cappedH ? 'a modell magassága a beállított plafonhoz ér, ' : ''}${cur.touchSideFrac >= 0.3 ? 'a maszkok a ROI oldalát érintik, ' : ''}` +
        `${!(cur.verdict && cur.verdict.meaningful) ? 'az előző modell morzsa/üres volt' : ''})`);
    const prev = cur;
    cur = await attempt(nextR, nextH, 'nagyobb térfogat');
    attempts.push(cur);
    if (cur.views.length < 8) { cur = prev; break; }
    if (cur.verdict && cur.verdict.meaningful && cur.stats.size_mm[2] < cur.roiH * 0.95) {
      autoWarnings.push(`A beállított méret (sugár ${o.roiR} mm, magasság ${o.roiH} mm) kevés volt a tárgyhoz, ezért a program automatikusan nagyobb térfogattal (sugár ${cur.roiR} mm, magasság ${cur.roiH} mm) számolt újra. Legközelebb állítsd a magasságot a tárgy valódi magasságára vagy kicsivel fölé.`);
      break;
    }
  }
  // A legjobb próbálkozás nyer; morzsa nem mehet át sikerként.
  const scored = attempts.filter(a => a.verdict).sort((a, b) => b.verdict.score - a.verdict.score);
  const best = (cur.verdict && cur.verdict.meaningful) ? cur : (scored[0] || cur);
  const views = best.views, mesh = best.mesh, stats0 = best.stats, carveStats = best.carveStats, grid = best.grid, field = best.field;
  debugViews = views;
  if (!mesh || !mesh.indices.length || !(best.verdict && best.verdict.meaningful)) {
    const fg = views.map(v => v.crop.fgFrac).filter(x => x != null).sort((a, b) => a - b);
    const fgMed = fg.length ? Math.round(fg[fg.length >> 1] * 100) : null;
    const bestTxt = best.verdict
      ? `A legjobb próbálkozás is csak morzsát adott: ${best.verdict.tris} háromszög, ${best.verdict.size.map(x => x.toFixed(1)).join(' x ')} mm. `
      : 'Egyik próbálkozás sem adott modellt. ';
    fail('A körvonalakból nem állt össze értelmes térbeli forma, pedig a jelölők és a kamerapózok rendben voltak. ' + bestTxt +
      'Valószínű ok sorban: 1) a tárgy nagyobb a beállított méretnél (most sugár ' + o.roiR + ' mm, magasság ' + o.roiH +
      ' mm; a program ' + attempts.length + ' térfogattal próbálkozott, a legnagyobb sugár ' + Math.max(...attempts.map(a => a.roiR)) +
      ' mm, magasság ' + Math.max(...attempts.map(a => a.roiH)) + ' mm volt) – mérd meg a tárgyat, és állítsd be a valódi méretét, a tárgy pedig legyen pontosan a lap közepén; ' +
      '2) a piros körvonal az ellenőrző képeken nem csak a tárgyat fedi (árnyék vagy szín-összeolvadás) – egyenletes fény kell, árnyék nélkül, a tárgy színe erősen térjen el a fehér laptól' +
      (fgMed != null ? ` (a körvonal most a kivágott terület medián ${fgMed}%-a volt)` : '') + '.');
  }

  // 6) színek
  await colorVertices(mesh, views, getImage, p => onProgress('color', p));
  say('színezés kész');
  const stats = stats0;
  const warnings = [...autoWarnings];
  if (carveStats.level === 'részleges') warnings.push('Csak részleges modell készült: a körvonalak nehezen egyeztek, ezért a program a legengedékenyebb beállítással faragott. A forma közelítő – nézd meg az ellenőrző képeket, és próbáld egyenletesebb fénnyel, árnyék nélkül.');
  else if (carveStats.level === 'engedékeny') warnings.push(`A körvonalak zajosak voltak, ezért a faragás engedékenyebb küszöbbel készült (${carveStats.allow} ellentmondó nézet engedve${carveStats.biasMm ? `, +${carveStats.biasMm} mm tágítás` : ''}). A modell kicsit vastagabb lehet a valódinál.`);
  if (carveStats.dropped.length) warnings.push(`${carveStats.dropped.length} kép körvonala kiugróan hibás volt, ezért kimaradt a faragásból (${carveStats.dropped.map(d => d.index == null ? '?' : '#' + (d.index + 1)).join(', ')}).`);
  if (Math.max(W, H) < 900) warnings.push(`A képek felbontása alacsony (${W}x${H}) – közelebb vagy nagyobb felbontással pontosabb lesz a modell.`);
  const out = { mesh, stats, grid, field, report: { f, hfov: 2 * Math.atan(W / 2 / f) * 180 / Math.PI, calib, framesTotal: count, framesPosed: frames.length, views: views.length, coverage, log, diag, carve: carveStats, warnings, opts: { roiR: o.roiR, roiH: o.roiH, grid: o.grid, usedRoiR: best.roiR, usedRoiH: best.roiH, attempts: attempts.length }, imgW: W, imgH: H } };
  out.debugViews = views;
  if (keepDebug) out.debug = { views, dets, frames };
  return out;
}
