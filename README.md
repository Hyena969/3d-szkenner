# 3D szkenner v2 – egyszerű tárgyak beolvasása telefon kamerájával

Egy weboldal-alkalmazás (nincs telepítés, a telefon böngészőjében fut). Egy kinyomtatott jelölőlap közepére teszel egy kis tárgyat, körbeforgatod vagy körbejárod, és az alkalmazás **színes 3D modellt** készít belőle (GLB, OBJ, PLY, STL). Mélységérzékelő nem kell, csak a sima kamera – Samsung Galaxy A54-en is megy.

## Mi változott a v2-ben?

- **Érthető vezetés:** nem nyers fokszámokat (pl. 150°, 345°) mutat, hanem azt, mennyit fordíts tovább a következő üres irányig, lefedettség-sávval és gyűrűvel.
- **Két mozgási mód:** forgótálca (lap+tárgy együtt forog, telefon áll) vagy körbejárás (lap+tárgy áll, te mozogsz).
- **Minden fotónál visszajelzés:** hány jelölőt látott, éles-e, elfogadva vagy elutasítva, okkal.
- **Soha nincs néma üres képernyő:** ha nem sikerül, magyar hibaüzenet mondja meg az okot és a teendőt, képenkénti visszajelzéssel.
- **Ellenőrző képek:** pirossal jelölve látod, hol találta meg a program a tárgy körvonalát.
- **Demó gomb:** kamera és lap nélkül, rajzolt képekből próbálhatod ki a feldolgozást és az eredmény-nézőt.
- **Napló másolása/letöltése** egy gombbal, ha hibát kell jelenteni.
- Telefonra hangolt alapbeállítások (kevesebb memória), vegyes álló/fekvő fotók kezelése feltöltésnél.

## 1. Feltöltés GitHubra (egyszer kell, frissítésnél csak Commit + Push)

A kamera használatához biztonságos (https) cím kell. Ezt a GitHub Pages ingyen adja. **A feltöltést te végzed GitHub Desktoppal.**

Első alkalommal:

1. Csomagold ki ezt a zip-et a Projects mappádba. Legyen a mappa neve `3d-szkenner`.
2. **GitHub Desktop** → `File` → `Add local repository…` → `Choose…` → válaszd ki a `3d-szkenner` mappát → `Add repository`. Ha azt írja, hogy ez nem Git-tároló, kattints a „create a repository” linkre, majd `Create repository`.
3. Bal alul a `Summary` mezőbe írd: `3D szkenner v2`, majd **`Commit to main`**.
4. Felül `Publish repository`. A `Name` legyen `3d-szkenner`. **Vedd ki a pipát a „Keep this code private” elől** (a GitHub Pages ingyenes csomagban csak nyilvános tárolóval működik; nincs benne semmi titok). `Publish repository`.
5. Böngészőben: github.com → a `3d-szkenner` tároló → `Settings` → bal oldalt `Pages` → `Source`: **Deploy from a branch** → `Branch`: **main**, mappa: **/docs** → `Save`.
6. 1–3 perc múlva ugyanazon az oldalon megjelenik a cím: `https://<felhasználóneved>.github.io/3d-szkenner/`. Nyisd meg telefonon, Chrome-ban. Első betöltésnél ~15 MB tölt le, utána gyors.

Frissítés (új verzió) esetén: másold a zip tartalmát a meglévő `3d-szkenner` mappára (felülírva), majd GitHub Desktopban **`Commit to main`**, utána **`Push origin`**. A Pages 1–3 perc alatt frissül; telefonon szükség esetén zárd be és nyisd újra az oldalt.

## 2. A jelölőlap nyomtatása

1. Az appban nyomd meg a **Lap megnyitása (PDF)** gombot, és nyomtasd ki **A4-es papírra, 100%-os méretben**. A nyomtató beállításában ne legyen „Illesztés a laphoz” / „Fit to page”, a méret legyen **100%** vagy „Tényleges méret”.
2. Mérd le vonalzóval a lapon a **100 mm-es vonalat**. Ha nem pontosan 100 mm (pl. 97 mm), írd be az app Beállításaiban a valódi hosszt.
3. A lap legyen sima, gyűrődésmentes, matt papíron. Ragaszd fel egy merev kartonra vagy a forgótálcára, hogy ne hullámozzon.

## 3. Használat forgótálcával (ajánlott)

1. Tedd a lapot a forgótálcára (vagy sima kartonra, amit az asztalon forgatsz), a tárgyat a lap közepén lévő üres területre (kb. 84 × 110 mm). A jelölőket ne takarja a tárgy. A tárgy színe térjen el a fehér laptól; ne legyen fekete, átlátszó vagy tükörfényes.
2. A telefont tedd állványra, kb. 25–35 cm-re, nézzen kb. 30–45°-ban lefelé a lapra. A lap nagyobb része legyen a képen.
3. Az appban válaszd a **Forgótálca** módot, nyomd meg a **Felvétel indítása** gombot, engedélyezd a kamerát.
4. Forgasd lassan a tálcát. A program magától fotóz, amikor jó a helyzet, és minden fotónál kiírja: elfogadva, hány jelölő, éles-e. A felső üzenet azt mondja, mennyit fordíts tovább a következő üres irányig; a sáv és a gyűrű mutatja a lefedettséget.
5. Egy teljes kör után emeld magasabbra (vagy ereszd alacsonyabbra) a telefont, és forgasd körbe újra. Összesen **25–40 fotó** ideális, legalább 8 kell.
6. **Kész** → várj (telefonon 1–3 perc). Az eredményt ujjal forgathatod; a **Nézet visszaállítása** gomb újrakeretezi. Mentés: GLB / OBJ / PLY / STL.

Körbejárással ugyanez, csak a lap és a tárgy áll mozdulatlanul, és te járod körbe a telefonnal (válaszd a **Körbejárás** módot).

## 4. Fotók feltöltése (ha a kamera nem indul)

Fényképezd le a tárgyat a Samsung kamera appal 25–40 irányból úgy, hogy a lap mindig látszódjon, majd az appban **Fotók kiválasztása**. Álló és fekvő képek keverve is mehetnek. HEIC képeket a böngésző nem mindig tud megnyitni – a telefon kamerájában állítsd be a JPG formátumot.

## 5. Demó

A **Demó kipróbálása** gomb rajzolt képekből készít modellt, kamera és lap nélkül. Ha a demó működik, de a saját fotóid nem, a hiba a felvételben van (fény, élesség, lap, tárgy színe) – nézd meg az ellenőrző képeket és a képenkénti visszajelzést.

## 6. Mit tud, és mit nem (őszintén)

- A forma a tárgy **körvonalaiból** készül (visual hull). A mélyedéseket, lyukakat, füleket **kitölti**, az alja **lapos**. Egyszerű, tömör tárgyra való.
- Mérettartomány: kb. 110 × 84 × 80 mm.
- Szintetikus (rajzolt) tesztképeken a kamerahelyzet hibája tizedmilliméteres, a sziluett pontossága 98% feletti. **Valódi telefonos fotón a fény, az árnyék és a papír hullámossága ronthat** – ezért van ellenőrző kép és képenkénti visszajelzés.
- Fekete részek a fekete jelölők közelében elveszhetnek a körvonalból.

## 7. Hibaelhárítás

| Jelenség | Teendő |
|---|---|
| „Nem látom a jelölőlapot” | A lap nagyobb része legyen a képen, jó fényben, élesen. |
| Fotó elutasítva: kevés jelölő | Közelebb, a lap ne legyen árnyékban, a tárgy ne takarja a jelölőket. |
| „Csak X használható felvétel van” | Több irányból, élesebben fotózz; nézd meg a képenkénti okokat. |
| Üres/hibás körvonal az ellenőrző képeken | A tárgy színe térjen el a fehértől; egyenletes fény, árnyék ne essen a lapra. |
| A modell torz, egy oldala hiányzik | Hiányos kör: minden irányból és két magasságból kell kép. |
| Nem indul a kamera | Chrome → a cím melletti zár → Engedélyek → Kamera: Engedélyezés. Vagy fotó-feltöltés. |
| Régóta nincs előrelépés | Mégse, majd kevesebb képpel vagy Gyors minőséggel próbáld. |
| Hiba jelentése | Nyomd meg a **Napló másolása** gombot, és küldd el a szöveget. |

## 8. Mappák

- `docs/` – maga az alkalmazás (ezt szolgálja ki a GitHub Pages).
- `docs/board_a4.pdf`, `board_a4.png` – a kinyomtatandó jelölőlap.
- `python/` – lapgenerátor és szintetikus tesztkép-készítő.
- `test/` – automata tesztek (Node.js és böngésző).
- `KUTATAS.md` – a vizsgált módszerek, forrásokkal.
