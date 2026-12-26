// Beépített szintetikus demó: 18 „fotó” egy képzeletbeli tárgyról az ArUco-lapon,
// hogy a teljes feldolgozás nyomtatott lap és kamera nélkül is kipróbálható legyen.
// A képek ugyanolyanok, mint egy valódi felvételsorozat: a lap textúrája (board_a4.png)
// perspektív vetítéssel kerül a lap síkjára, rajta egy színes hasáb-tárgy áll,
// körülötte egyszínű asztal. A kamerák körbejárják a tárgyat három magasságból.
//
// A renderelő rész (demoCamera / renderDemoView) böngészőfüggetlen tiszta JS,
// így a Node-os teszt (test/demo_node_test.mjs) pontosan ugyanezt a generálást futtatja.

export const DEMO = {
  W: 960, H: 720,          // kép mérete képpontban
  f: 788,                  // fókusztávolság képpontban (~62° vízszintes látószög)
  views: 18,               // nézetek száma (20°-onként körbe)
  elevations: [32, 48, 60],// emelkedési szögek fokban, váltakozva
  dist: 320,               // kamera–célpont távolság mm-ben
  target: [0, 0, 14],      // célpont a lap koordináta-rendszerében (mm)
  sheetMm: [210, 297],     // A4 lap mérete mm-ben
  originUV: [105, 148.5],  // a lap origójának helye a lapon, mm-ben (board.json)
  table: [150, 108, 70],   // asztal színe
};

// ---------- kis vektor-segédek ----------
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); };

// Az i-edik demó-kamera: középpont (C), forgatás sorai (R: jobbra/le/előre), eltolás (t).
// A póz ugyanaz a konvenció, mint a pipeline-ban: kamera-pont = R * világ-pont + t.
export function demoCamera(i) {
  const az = i * 2 * Math.PI / DEMO.views;
  const elDeg = DEMO.elevations[i % DEMO.elevations.length];
  const el = elDeg * Math.PI / 180, T = DEMO.target, d = DEMO.dist;
  const C = [T[0] + d * Math.cos(el) * Math.cos(az),
             T[1] + d * Math.cos(el) * Math.sin(az),
             T[2] + d * Math.sin(el)];
  const fwd = norm(sub(T, C));
  const right = norm(cross(fwd, [0, 0, 1]));
  const down = cross(fwd, right);
  const R = [right, down, fwd];
  const t = R.map(r => -dot(r, C));
  return { C, R, t, azDeg: az * 180 / Math.PI, elDeg };
}

// Világ-pont vetítése képpontra: [u, v, mélység].
function project(cam, p) {
  const q = cam.R.map((r, i) => dot(r, p) + cam.t[i]);
  return [DEMO.W / 2 + DEMO.f * q[0] / q[2], DEMO.H / 2 + DEMO.f * q[1] / q[2], q[2]];
}

// Egy hasáb látható lapjai lapos árnyalással (alja nincs, a lapon áll).
// cz = az alj magassága, sz = magasság; a szorzók adják a lapok eltérő világosságát.
function boxFaces(cx, cy, cz, sx, sy, sz, base) {
  const x = [cx - sx / 2, cx + sx / 2], y = [cy - sy / 2, cy + sy / 2], z = [cz, cz + sz];
  const v = [];
  for (const zz of z) for (const yy of y) for (const xx of x) v.push([xx, yy, zz]);
  // v sorrendje: alsó szint (x0y0, x1y0, x0y1, x1y1), majd felső szint ugyanígy.
  const F = [[4, 5, 7, 6, 1.0],   // tető
             [0, 1, 5, 4, 0.62],  // -y oldal
             [2, 6, 7, 3, 0.78],  // +y oldal
             [0, 4, 6, 2, 0.5],   // -x oldal
             [1, 3, 7, 5, 0.88]]; // +x oldal
  return F.map(([a, b, c, d, s]) => ({ pts: [v[a], v[b], v[c], v[d]], col: base.map(q => Math.round(q * s)) }));
}

// A demó-tárgy: piros alaphasáb, rajta kisebb kék hasáb (összmagasság 42 mm).
function objectFaces() {
  return [...boxFaces(0, 0, 0, 72, 38, 24, [205, 70, 45]),
          ...boxFaces(-4, 0, 24, 38, 34, 18, [60, 120, 205])];
}

// Kitöltött sokszög rajzolása soronkénti pásztázással (festő-algoritmushoz).
// A mask (ha van) a tárgy sziluettjét gyűjti – a böngészőben nem kell, a teszthez igen.
function fillPoly(img, mask, pts) {
  const { W, H } = DEMO;
  const minY = Math.max(0, Math.floor(Math.min(...pts.map(p => p[1]))));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(...pts.map(p => p[1]))));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y))
        xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.round(xs[k])), x1 = Math.min(W - 1, Math.round(xs[k + 1]));
      for (let x = x0; x <= x1; x++) {
        const o = (y * W + x) * 4;
        img.data[o] = img.col[0]; img.data[o + 1] = img.col[1]; img.data[o + 2] = img.col[2]; img.data[o + 3] = 255;
        if (mask) mask[y * W + x] = 255;
      }
    }
  }
}

// Egy demó-nézet renderelése.
// sheet = { data, width, height, pxPerMm }: a lap képe RGBA-ban (a board_a4.png tartalma).
// Visszaad: { data (RGBA Uint8ClampedArray), width, height, mask, cam }.
export function renderDemoView(sheet, i, wantMask = false) {
  const { W, H, f } = DEMO;
  const cam = demoCamera(i), { C, R } = cam;
  const data = new Uint8ClampedArray(W * H * 4);
  const sd = sheet.data, sw = sheet.width, sh = sheet.height, ppm = sheet.pxPerMm;
  const [ou, ov] = DEMO.originUV, [sheetW, sheetH] = DEMO.sheetMm;
  const [tr, tg, tb] = DEMO.table;

  // 1) Háttér + lap: képpontonkénti sugár–sík metszés a lap síkjával (z = 0).
  //    A sugár iránya világban: right*dcx + down*dcy + fwd, ahol dc a képpont
  //    normalizált kamera-koordinátája. Soronként csak az x szerinti lépés változik.
  for (let y = 0; y < H; y++) {
    const dcy = (y - H / 2) / f;
    let dx = R[1][0] * dcy + R[2][0] + R[0][0] * (-W / 2 / f);
    let dy = R[1][1] * dcy + R[2][1] + R[0][1] * (-W / 2 / f);
    let dz = R[1][2] * dcy + R[2][2] + R[0][2] * (-W / 2 / f);
    const stepX = R[0][0] / f, stepY = R[0][1] / f, stepZ = R[0][2] / f;
    let o = y * W * 4;
    for (let x = 0; x < W; x++, o += 4, dx += stepX, dy += stepY, dz += stepZ) {
      let r = tr, g = tg, b = tb; // alapból asztal
      if (dz < -1e-9) {
        const s = -C[2] / dz; // a sugár és a z=0 sík metszése
        const u = C[0] + dx * s + ou;   // lap-koordináta mm-ben (u jobbra)
        const v = -(C[1] + dy * s) + ov; // v lefelé, ahogy a lapon nyomtatva van
        if (u >= 0 && u < sheetW && v >= 0 && v < sheetH) {
          // Bilineáris mintavétel a lap képéből (csak a piros csatorna: a lap szürkeárnyalatos).
          const fx = Math.min(sw - 1.001, Math.max(0, u * ppm - 0.5));
          const fy = Math.min(sh - 1.001, Math.max(0, v * ppm - 0.5));
          const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
          const p00 = (y0 * sw + x0) * 4, p10 = p00 + 4, p01 = p00 + sw * 4, p11 = p01 + 4;
          const val = (sd[p00] * (1 - ax) + sd[p10] * ax) * (1 - ay)
                    + (sd[p01] * (1 - ax) + sd[p11] * ax) * ay;
          // Enyhén meleg papírfehér, a fekete ne legyen teljesen fekete (mint fotón).
          const lum = 18 + val / 255 * 227;
          r = lum; g = lum * 0.985; b = lum * 0.95;
        }
      }
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
  }

  // 2) Tárgy: lapok mélység szerint hátulról előre (festő-algoritmus).
  const mask = wantMask ? new Uint8Array(W * H) : null;
  const faces = objectFaces()
    .map(fc => {
      const pts = fc.pts.map(p => project(cam, p));
      return { pts, col: fc.col, depth: pts.reduce((s, p) => s + p[2], 0) / pts.length };
    })
    .sort((a, b) => b.depth - a.depth);
  const img = { data, col: null };
  for (const fc of faces) { img.col = fc.col; fillPoly(img, mask, fc.pts); }

  return { data, width: W, height: H, mask, cam };
}

// A lap képének betöltése és fele felbontásra kicsinyítése (6 képpont/mm bőven elég,
// a markerek a demó-képeken ~50 képpont szélesek). Egyetlen canvas-t használ,
// amit utána a kimeneti képekhez újrahasznosítunk.
async function loadSheet(canvas) {
  const url = new URL('../board_a4.png', import.meta.url);
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Nem sikerült betölteni a demóhoz a lap képét (board_a4.png).');
  const blob = await resp.blob();
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch (e) {
    // Tartalék régebbi böngészőkre: sima <img> elem.
    bmp = await new Promise((resolve, reject) => {
      const img = new Image(), u = URL.createObjectURL(blob);
      img.onload = () => { URL.revokeObjectURL(u); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(u); reject(new Error('Nem sikerült betölteni a demóhoz a lap képét (board_a4.png).')); };
      img.src = u;
    });
  }
  const srcW = bmp.width, srcH = bmp.height;
  const ppm = 6; // képpont/mm a kicsinyített textúrán
  canvas.width = Math.round(DEMO.sheetMm[0] * ppm);
  canvas.height = Math.round(DEMO.sheetMm[1] * ppm);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (bmp.close) bmp.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data: img.data, width: img.width, height: img.height, pxPerMm: ppm, srcW, srcH };
}

// 18 szintetikus demó-kép készítése JPEG File/Blob tömbként, ugyanabban a formában,
// ahogy a fotóválasztás adja a képeket a feldolgozásnak.
// onProgress(kesz, osszes) minden elkészült kép után hívódik.
export async function makeDemoFiles(onProgress = () => {}) {
  const canvas = document.createElement('canvas'); // egyetlen canvas az egész generáláshoz
  const sheet = await loadSheet(canvas);
  canvas.width = DEMO.W; canvas.height = DEMO.H; // ugyanaz a canvas, most kimenetnek
  const ctx = canvas.getContext('2d');
  const files = [];
  for (let i = 0; i < DEMO.views; i++) {
    const view = renderDemoView(sheet, i);
    ctx.putImageData(new ImageData(view.data, DEMO.W, DEMO.H), 0, 0);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) throw new Error('A böngésző nem tudta JPEG-képpé alakítani a demó-képet.');
    const name = `demo-${String(i + 1).padStart(2, '0')}.jpg`;
    let file;
    try { file = new File([blob], name, { type: 'image/jpeg' }); }
    catch (e) { file = blob; } // ha nincs File konstruktor, a Blob is megfelel
    files.push(file);
    onProgress(i + 1, DEMO.views);
    // Lélegzetvétel a felületnek, hogy ne fagyjon le generálás közben.
    await new Promise(r => setTimeout(r, 0));
  }
  canvas.width = 0; canvas.height = 0; // a canvas memóriájának felszabadítása
  return files;
}
