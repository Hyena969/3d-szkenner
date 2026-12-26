# Kamerás 3D szkennelés – a vizsgált módszerek (2026. december)

A mintavideó a **SnugFit O&P 3D Scanner** nevű iPhone-app (ortézis/protézis készítéshez). A bolti leírása szerint az iPhone előlapi FaceID (TrueDepth) mélységkamerájával vagy a hátoldali kamerával szkennel; csak iPhone/iPad. A videón a zöld mélységréteg, a „18 cm” távolság, a bal oldali piros/zöld sáv és a növekvő fehér háló mind mélységérzékelős (TrueDepth) felvételre utal. A Galaxy A54-ben nincs ilyen érzékelő, ezért kameraképes (érzékelő nélküli) módszer kellett.

| Módszer | Hogyan működik | Telefon (A54) | Otthoni PC (i5-6400, Radeon HD 6670, nincs CUDA) | Döntés |
|---|---|---|---|---|
| Mélységérzékelős fúzió (TrueDepth, LiDAR) | A mélységképeket egy 3D hálóba olvasztja | Nincs érzékelő | – | Nem megy |
| ARCore Depth API | Mozgásból becsül mélységet, ToF nem kell | Csak natív Android app; az A54 támogatása nem ellenőrzött | – | Későbbi bővítés |
| WebXR mélység (Chrome) | Ugyanez weben | Kísérleti, eszközfüggő | – | Későbbi bővítés |
| Fotogrammetria (COLMAP, Meshroom) | Sok képből pontfelhő, majd háló | Felhőben vagy PC-n | A sűrű lépés CUDA-t kér, a gépeden nem fut | Nem ez a v1 |
| NeRF / Gaussian Splatting | Tanult 3D jelenet | Nem | CUDA/erős GPU kell | Nem megy |
| Feed-forward modellek (Depth Anything 3, VGGT) | Pár képből póz + mélység egy hálózattal | Nem | Kis modell (DA3-Small/Base, Apache-2.0) CPU-n lassan futna | v2 ötlet |
| **Jelölőlap + sziluett-faragás (Qlone-szerű)** | Kinyomtatott ArUco-markerekről kamerapóz, a körvonalakból 3D forma | **Böngészőben fut** | **Böngészőben fut** | **Ezt építettem (v1)** |
| Kész appok (KIRI Engine, RealityScan, Polycam, Scaniverse, MagiScan, Pix4Dcatch) | Felhős fotogrammetria vagy gépi mélység | Play Store-ban vannak | – | Kipróbálásra érdemes viszonyítási alap |

Play Store-értékelések a keresés napján: KIRI Engine 4,08; RealityScan Mobile (Epic) 3,86; MagiScan 3,67; Pix4Dcatch 3,62; Polycam 3,36; Scaniverse 2,51. Az ingyenes korlátokat nem ellenőriztem.

## A v1 felépítése

Jelölőlap (58 ArUco-marker, 20 mm) → marker-detektálás és kamerapóz (OpenCV.js, solvePnP) → fókusz-önkalibráció (visszavetítési hiba minimalizálása) → tárgy-körvonal képenként (GrabCut + a lap referenciaképe mint előzetes tudás) → soft visual hull faragás → felületháló (surface nets) → simítás → csúcsszínek a legjobb 2 nézetből → GLB/OBJ/PLY/STL.

## Mért pontosság (szintetikus teszt, 40 kép)

- Fókusz: 1050,0 px becsült, 1050 px valódi. Kamerahely-hiba: medián 0,09 mm.
- Tökéletes körvonalakkal a térfogat-átfedés (IoU) legfeljebb 0,80 – ez a visual hull elvi korlátja a homorú részeken.
- Valós GrabCut-körvonalakkal: IoU 0,74, felületi eltérés átlag 1,3 mm, medián 0,6 mm, 90% alatt 3,8 mm.

## v2 ötletek

1. Fotó-konzisztencia alapú faragás: a homorú részek is előjönnek.
2. WebXR/ARCore pózok a jelölőlap helyett, így nem kell nyomtatni.
3. Depth Anything 3 (Small/Base) a mélységi finomításhoz.
4. Sűrű többnézetes sztereó a PC-n (CPU-s COLMAP) a nehezebb tárgyakhoz.

## Források

- Google ARCore Depth API: https://developers.google.com/ar/develop/depth
- Depth Anything 3: https://github.com/bytedance-seed/depth-anything-3
- pycolmap: https://github.com/colmap/pycolmap
- OpenCV.js: https://github.com/techstark/opencv-js
- SnugFit O&P 3D Scanner: appstoretracker.com és toolkit3dhelp.zendesk.com adatlapjai
