# 3D szkenner – egyszerű tárgyak beolvasása telefon kamerájával

Egy weboldal-alkalmazás (nincs telepítés, a telefon böngészőjében fut). Egy kinyomtatott jelölőlap közepére teszel egy kis tárgyat, körbejárod a telefonnal, és az alkalmazás **színes 3D modellt** készít belőle (GLB, OBJ, PLY, STL). Mélységérzékelő (LiDAR, FaceID) nem kell, csak a sima kamera – ezért Samsung Galaxy A54-en is megy.

## 1. Feltöltés GitHubra, hogy a telefonról elérd (egyszer kell)

A kamera használatához biztonságos (https) cím kell. Ezt a GitHub Pages ingyen adja.

1. Csomagold ki ezt a zip-et a Projects mappádba. Legyen a mappa neve `3d-szkenner`.
2. **GitHub Desktop** → `File` → `Add local repository…` → `Choose…` → válaszd ki a `3d-szkenner` mappát → `Add repository`. Ha azt írja, hogy ez nem Git-tároló, kattints a „create a repository” linkre, majd `Create repository`.
3. Bal alul a `Summary` mezőbe írd: `Első verzió`, majd `Commit to main`.
4. Felül `Publish repository`. A `Name` legyen `3d-szkenner`. **Vedd ki a pipát a „Keep this code private” elől** (a GitHub Pages ingyenes csomagban csak nyilvános tárolóval működik; nincs benne semmi titok). `Publish repository`.
5. Böngészőben: github.com → a `3d-szkenner` tároló → `Settings` → bal oldalt `Pages` → `Source`: **Deploy from a branch** → `Branch`: **main**, mappa: **/docs** → `Save`.
6. 1–3 perc múlva ugyanazon az oldalon megjelenik a cím: `https://<felhasználóneved>.github.io/3d-szkenner/`. Nyisd meg telefonon, Chrome-ban. Első betöltésnél ~15 MB tölt le, utána gyors.

Frissítés később: ha módosul a mappa, GitHub Desktopban `Commit to main`, majd `Push origin`.

## 2. Használat

1. Nyomtasd ki a `Lap megnyitása (PDF)` gombbal megnyíló jelölőlapot **A4-re, 100%-os méretben** (ne „illeszd az oldalhoz”). Mérd le a lapon a 100 mm-es vonalat; ha nem pontosan 100 mm, írd be a Beállításokban.
2. Tedd a lapot sima asztalra, a tárgyat a középső üres részre (kb. 84 × 110 mm). A tárgy színe térjen el a fehér laptól; ne legyen fekete, átlátszó vagy tükörfényes.
3. Nyomd meg a **Felvétel indítása** gombot, engedélyezd a kamerát. A bal oldali sáv zöld, ha jó a helyzet, és a program magától fotóz. Jobb alul a gyűrű mutatja, melyik irányból van már kép. Járd körbe a tárgyat kétszer: egyszer alacsonyabb, egyszer magasabb szögből. 25–40 kép jó.
4. `Kész` → várj 20 másodperctől 2–3 percig (telefontól függ). Az eredményt ujjal forgathatod. Mentés: GLB / OBJ / PLY / STL.
5. Másik út: lefényképezed a tárgyat a Samsung kamera appal 25–40 irányból (a lap mindig látszódjon), és a **Fotók kiválasztása** gombbal feltöltöd.

## 3. Mit tud, és mit nem (őszintén)

- A forma a tárgy **körvonalaiból** készül (visual hull). Ezért a mélyedéseket, lyukakat, füleket, a tárgy belsejét **kitölti**, az alját **laposra** csinálja. Egyszerű, tömör tárgyra (doboz, kocka, figura, szerszámfogantyú) való, csésze belsejére nem.
- Mérettartomány: kb. 110 × 84 × 80 mm. Ennél nagyobbhoz nagyobb jelölőlap kell.
- A pontosság a lap nyomtatási méretétől függ. 100%-os nyomtatásnál mm-pontos méreteket ad.
- Szintetikus (számítógéppel renderelt) játékautón mértem: átlagos felületi eltérés ~1,3 mm, medián ~0,6 mm, a kamera fókusztávolságát 0,1%-on belül eltalálta. **Valódi telefonos fotóval még nem próbáltam**, ott a fény, az árnyék és a papír hullámossága ronthat. Ha a modell rossz, küldd el a képeket, és hangolom.

## 4. Hibaelhárítás

| Üzenet / jelenség | Teendő |
|---|---|
| „Nem látom a jelölőlapot” | A lap nagyobb része legyen a képen, jó fényben, élesen. |
| „Nincs elég felvétel, amin legalább 6 jelölő látszik” | Közelebbről, éles képekkel, a lap ne legyen árnyékban. |
| A modell torz, egy oldala hiányzik | Hiányos körbejárás: minden irányból kell kép. |
| A tárgy fekete része hiányzik | A fekete részeket a program nehezen választja el a fekete jelölőktől. Világosabb színű tárgyat válassz, vagy a fekete rész ne érjen a jelölők közelébe. |
| Nem indul a kamera | Chrome → a cím melletti zár → Engedélyek → Kamera: Engedélyezés. Vagy használd a fotó-feltöltést. |

## 5. Mappák

- `docs/` – maga az alkalmazás (ezt szolgálja ki a GitHub Pages).
- `docs/board_a4.pdf`, `board_a4.png` – a kinyomtatandó jelölőlap.
- `python/` – a jelölőlap generálója és a szintetikus tesztkép-készítő.
- `test/` – automata tesztek (Node.js és böngésző).
- `KUTATAS.md` – az összes vizsgált módszer, forrásokkal.
