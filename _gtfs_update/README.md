# GTFS menetrend-frissítő pipeline

Erről a mappáról tudni kell legközelebb, amikor a menetrendet (`city-data.js`,
`intercity-data.js`) friss hivatalos adatokkal kell összevetni/frissíteni.

## Hivatalos GTFS-források

- **Veszprém helyi buszok**: `https://gtfs.menetbrand.com/download/veszprem/`
- **VOLÁNBUSZ helyközi (országos, ~100MB)**: `https://gtfs.menetbrand.com/download/volanbusz/`

Mindkettő ingyenes, regisztráció/API-kulcs nélküli, közvetlen GET. Ez a
MenetBrand GTFS-tükre — ugyanezt a forrást használja a menetrend.app is a
vidéki (nem budapesti) járatokhoz. A VOLÁNBUSZ saját `volanbusz.hu/hu/menetrendek/gtfs`
oldala mostanra a MÁV-csoportra irányít át (cégadatos igénylőlap), ezért ez a
MenetBrand-tükör a praktikusabb út.

## Script-lánc (ebben a sorrendben futtatva)

1. `curl` a fenti két URL-re → `veszprem/gtfs.zip`, `volanbusz/gtfs.zip`, majd `unzip`
2. `01-date-profile.js` — a helyi feed naponkénti trip-számából empirikusan
   megtalálja, mikor vált a "tanítási időszak" (workday) a "nyári szünet"
   (schoolholiday) menetrendre. **Ezt minden frissítéskor újra kell futtatni**,
   és a `lib/calendar.js`-ben át kell írni a `WORKDAY_CUTOFF`-ot (a tanítási
   időszak utolsó napja) és a `SPECIAL_DATES`-t (saját különmenetrendű napok,
   pl. szenteste, karácsony -- az ezeken futó szolgáltatások "special"
   kategóriába kerülnek, és kimaradnak, különben a "_VV" azonosítójuk miatt a
   rendes hétvégibe keverednének). Ezt használja a 03-as és a 19-es script is.
   A 2026-12-es feed (20261201–20261230): 12-18-ig tanítási időszak, 12-21–23
   téli szünet, 12-24/25/26 külön menetrend, 12-28–30 szombati menetrend
   (ezt az app nem tudja, nincs dátum szerinti naptípus). **Figyelem**: a helyi feed nem mindig fedi le a
   teljes évet — a 2026-11-es feed csak 20261101–20261213 közt érvényes, és
   nincs benne tanszüneti időszak. Ilyenkor a `WORKDAY_CUTOFF`-ot a feed végére
   kell állítani (különben MINDEN hétköznapi trip "schoolholiday" lesz), és a
   `04-diff` schoolholiday-eltéréseit figyelmen kívül kell hagyni (a
   `city-data.js` schoolholiday adata ilyenkor marad a régi).
   Frissítés előtt a régi `veszprem/`/`volanbusz/` mappát érdemes
   `*_old_YYYYMMDD/` néven megtartani (gitignore-olva) — a régi és az új feed
   összevetése választja szét a valódi változást a régóta meglévő kézi
   kurálási eltérésektől.
2. `02-day-signatures.js` — feltáró script, megmutatja a service_id-k
   napszak-mintázatát (`_HP`/`_SZ`/`_VV` szuffixumok jelentése).
3. `03-extract-veszprem.js` — kinyeri a helyi buszok menetrendjét
   workday/schoolholiday/weekend bontásban, `veszprem-extracted.json`-be.
4. `04-diff-veszprem.js` — összeveti a jelenlegi `city-data.js`-t a friss
   kinyert adattal, `veszprem-diff.json` riportot ír. **A konzol-összefoglaló
   mostantól (2026-08-22 óta) hangosan kiírja a `matchScore < 4` (RÉSZLEGES)
   párosításokat is** — ez a diffCount-tól FÜGGETLEN jelzés, mert az
   időpont-összevetés csak az anchor megállónál történik, a végállomás/
   megállólista helyességét nem garantálja. Ez fogta meg (utólag, kézi
   nyomozással) hogy a 4A busz "vissza" iránya hónapokig a 4-es busz adatával
   volt összekeverve (`city-data.js`), miközben minden korábbi futás
   diffCount:0-t mutatott. Mindig nézd át kézzel ezeket a sorokat — némelyik
   ártalmatlan (pl. egy vonalnak genuinely több, eltérő hosszúságú
   route-variánsa van, mint a 2/5/47-es busznál), de előfordulhat köztük
   valódi adathiba is, mint a 4A esetében volt.
   **A `city-data.js` kézi javítása után MINDIG futtasd a
   `17-verify-city-stops.js`-t** (ld. lentebb) — a `04-diff` csak az
   indulási időket veti össze, a megállósort/peronokat nem.
5. `05-filter-intercity-trips.js` — az országos VOLÁNBUSZ GTFS-ből kiszűri a
   Nemesvámos-i vonalakat (`WANTED_LINES` tömb — **ha új vonal kerül be, ezt
   kézzel bővíteni kell**).
6. `06-filter-stop-times.js` — streamelve kiszűri a 100MB-os `stop_times.txt`-ből
   a releváns trip-eket (ne próbáld egyben `readFileSync`-elni, túl nagy).
7. `07-extract-intercity.js` — kinyeri a szűrt trip-ek teljes megálló-idő
   táblázatát, napszak-besorolással (a `calendar.txt` `service_desc` szövegéből,
   ld. lentebb).
8. `08-diff-intercity.js` — összeveti az `intercity-data.js`-t a friss adattal,
   a Nemesvámos-i megállóra (`autóbusz-váróterem`/`autóbusz-forduló`) horgonyozva.
9. `09-regenerate-intercity.js` — a jóváhagyott eltérések alapján teljesen
   újragenerálja az érintett irányok `trips` tömbjét (a `stops` listát
   érintetlenül hagyja).
10. `10-apply-intercity.js` — beírja az újragenerált adatot az
    `intercity-data.js`-be (JSON-parse → mező-csere → visszaírás, formátum
    megtartva).
11. `11-add-platform-codes.js` — a `stops.txt` `platform_code` mezőjét
    beírja minden `intercity-data.js`-beli megálló-előfordulásba
    (`platformCode` mező) — ez adja a megálló-néző címkézési hierarchiájának
    legmagasabb prioritású forrását (`data.js` `_intercityPlatforms()`).
    Kell hozzá futtatás után `10-apply-intercity.js` után.
12. `12-verify-against-raw.js` — **független** ellenőrzés: KÖZVETLENÜL a
    nyers `trips.txt`+`calendar.txt`+`intercity-filtered-stop-times.json`
    fájlokból építi fel az "igazságot" (nem a pipeline saját extract/
    regenerate köztes kimenetét használja), és összeveti azzal, amit
    `getIntercityDeparturesForPlatformLabel` ténylegesen visszaadna minden
    app-beli platform × napszak kombinációra. **Minden érdemi módosítás után
    futtasd** — ez fogta meg a `09-regenerate-intercity.js` canonical-
    ordering hibáját ÉS a `getIntercityDeparturesForPlatformLabel`
    "üres indulási lista a modellezett szakasz végén" hibáját is
    (2026-08-21). A script maga a WANTED_LINES-ban szereplő ÖSSZES vonalat
    (jelenleg `7367`, `7376` is) beleszámolja az "igazságba" — ha ezek nem
    részei az app 13 modellezett route/dir-jének, a köztük lévő átfedő
    (megosztott, pl. "Veszprém, József Attila utca") megállóknál emiatt
    lesznek "raw-ban van, app-ban nincs" típusú, VÁRHATÓ eltérések — ez nem
    hiba, csak azt jelenti, hogy azok a vonalak nincsenek modellezve. Ha
    valódi hibát keresel, szűrj csak a 7 saját vonalra (`OUR_LINES`,
    ld. a script forrását egy módosított változatban, vagy egyszerűen nézd
    át kézzel az eltéréseket route_short_name szerint).

13. `14-generate-city-shapes.js` — legenerálja a `city-shapes.js`-t
    (városi buszok térkép-vonalai) a `veszprem/` mappa `shapes.txt`+
    `trips.txt`+`routes.txt`-jéből — UGYANABBÓL a snapshotból, mint a
    `03-extract-veszprem.js`, hogy a `shape_id`-k garantáltan egyezzenek a
    kettő közt (korábban egy külön, elavuló `_tmp_geocoding/` snapshotot
    használó, nem dokumentált szkript — `_temp/generate-city-shapes.js` —
    végezte ezt, most a rutin lánc része). A WANTED busz-lista a
    `city-data.js`-ből származik (nem kézzel karbantartott tömb).
14. `15-generate-dep-shapes.js` — legenerálja a `city-dep-shapes.js`-t:
    minden városi busz-induláshoz (busId+irány+napszak+perc) hozzárendeli a
    valódi GTFS `shape_id`-t, a `04-diff-veszprem.js`-ével azonos
    anchor-stop-illesztéssel. **Teljesen KÜLÖN fájl a `city-data.js`-től**
    (az kézi kurálás, tömör JS-literál formátumú, nem tiszta JSON — gépi
    visszaírás kockázatos lenne rá). A `timetable-modal.jsx` `BusRouteMap`-je
    ezt olvassa ki, hogy egy kiválasztott induláshoz a MEGFELELŐ GTFS
    shape-variánst rajzolja ki a térképre (nem egy végpont-távolság+
    megálló-lefedettség heurisztikával találgatva, ami igazoltan rossz
    variánst is választhatott — pl. a 13-as busz "Hotelig" rövidített
    indulásainál a teljes hosszú útvonalat rajzolta ki, 2026-08-22-én
    javítva). Kétséges esetek (egy percen belül több eltérő shapeId)
    kihagyva a lookupból — ilyenkor a `BusRouteMap` a régi heurisztikára
    esik vissza, változatlanul. Jelenleg 100%-os a lefedettség (2141/2141
    induláshoz sikerült shape_id-t rendelni).

**FONTOS jövőbeli GTFS-frissítéskor**: a `14`/`15` lépéseket IS újra kell
futtatni a `03-extract-veszprem.js` után (nem csak a helyközi 05-12 láncot)
— korábban a `city-shapes.js` generálása teljesen külön, nem dokumentált
folyamat volt, könnyű volt elfelejteni.

## Kézi, egyszeri patch-scriptek (nem a fenti automatikus lánc része)

- `13-add-missing-stops.js` — a 2026-08-21-i útvonal-áttekintés során,
  útvonalanként a userrel egyeztetve hozzáadott hiányzó (de valóban
  Nemesvámos belterületi) megállók a `stops` listákhoz (`7361`/`7363`/`7366`
  `iskola`, plusz `7366` `haza`/`iskola` levágások a fordulónál). Idempotens
  (újrafuttatható, kihagyja a már megtörtént módosításokat), de **ne bővítsd
  tovább vakon** — minden route/dir-hez tartozó döntés a userrel egyeztetve,
  nyers GTFS trip-ek teljes kilistázásával lett meghozva, ne generalizálj egy
  mintatrip-ből. Ha legközelebb egy ÚJ GTFS-ben más/több stop jelenik meg,
  ugyanezt a manuális, route-onkénti átvizsgálási folyamatot kell megismételni
  — ez NEM automatizálható biztonságosan (a döntés mindig "ez tényleg
  Nemesvámos belterületi, ténylegesen használt megálló-e" jellegű ítélet).

- `16-patch-belvaros-2026-11.js` — a 2026-11-es városi feedben a Petőfi
  Színháznál folyó építkezés miatti **ideiglenes** (a user szerint kb. 1 éves)
  belvárosi megálló-átszervezés átvezetése a `city-data.js` megállólistáiba:
  Iskola utca (SP1824), Megyeház tér (SP1664), régi Petőfi Színház (SP1670)
  helyett az új "Megyeház tér (Petőfi Színház)" (SP2185) és a Petőfi Színház
  (SP1630); 8A rövidítés a Megyeház tér (Petőfi Színház)-ig, 16 (hétvége)
  hosszabbítás Csererdőig, 4A/15A végállomás-platformcsere. NEM idempotens.
  **Az építkezés végén** (amikor egy új GTFS-ben a régi stop_id-k
  visszatérnek) a visszaálláshoz a `veszprem_old_20260816/` snapshot és a
  script `PATCHES` listája a referencia. A patch után újra kell generálni:
  `14`, `15`, `_tmp_geocoding/build-walk-graph.js`, és a `schools.js`
  érintett (belvárosi) iskoláinak `nearbyStops` listáját.

- `17-verify-city-stops.js` — **ellenőrző script, minden városi frissítés
  végén futtatandó** (`node _gtfs_update/17-verify-city-stops.js`, kilépési
  kód 1, ha eltérés van). A `city-data.js` minden irányának megállósorát
  peron-ID (spId) szinten veti össze a legjobban illeszkedő GTFS-
  menetváltozattal, és a megállóneveket a `stops.txt`-vel. Azért kell, mert a
  menetrend-ablak a megállókat a GTFS shape-re szűri, így a rossz megállósor
  vagy a rossz oldali peron a felületen nem látszik, csak a tervezőben és a
  megálló-nézőben okoz hibát. 2026-11-04-én ez találta meg: a 16/28/43 PDF-ből
  örökölt Dugovics–Paál–Egry–Kemecse kerülőjét, a "Continental" → "AUMOVIO"
  névváltozást, és 9 irányban (4, 6, 8, 11, 16, 21) 24 felcserélt peront
  (az app az ellentétes irány peronját használta) — mind javítva, azóta 0
  eltérés. **Az ellenőrzés "régi eltérés" sorait ne tedd félre** — ezek
  mind valódi hibák voltak.

- `18-patch-network-2026-12.js` — kézi, egyszeri patch (NEM idempotens, a v3.58-as
  `city-data.js`-re): a 2026-12-es feed hálózati változásai. 1-es Dózsavároson át
  (hétvégén nem jár), új 1A a régi 1-es útvonalon, 13-as Kádártai úti forduló ↔
  Csererdő (hétvégén csak a Hotelig, vasárnap → `variantOf`-blokk), 12 → 18A
  (érkezés az SP1858-as beállóra), `variantOf`-blokkok az 5-ös Tüzér utcai és a
  20-as Sepsiszentgyörgy utcai meneteihez. Az új megállólisták a GTFS
  leggyakoribb megállósorából és menetidejéből készülnek.

- `19-apply-city-departures.js` — **az indulási idők újragenerálása** a városi
  GTFS-ből, MINDEN irány-blokkra (`--write` nélkül csak riport). A megállólistákhoz
  nem nyúl. Minden GTFS-menet ahhoz az app-blokkhoz kerül, amelyikkel a legtöbb
  közös peronja van — így kerülnek a változat-menetek a `variantOf`-blokkjukba. A
  változatlan időpontok megtartják a jegyzetüket, az új, jegyzetet igénylő
  időpontokat kilistázza (a 18-as Valeo-betérés és a 8-as Valeo-kihagyás
  jegyzete szabály alapú). A napfüggő változatokat (ugyanaz a menet egyes
  napokon pár perccel eltolva, pl. 1-es 6:48/6:53) összevonja: a több napon
  érvényes marad, kivéve ha a `PDF_PREFER` mást ír elő. **A hivatalos PDF-menetrend
  (vbusz.hu, a megállókban kirakott) a mérvadó** (user, 2026-12-02): a GTFS pár
  napon régi időpontokat is tartalmaz. Frissítéskor a napfüggő párokat vesd össze a
  PDF-fel (képként mentett PDF, oldalanként kell renderelni). Futtatás után: `17`, `14`, `15`, `build-walk-graph.js`, és a
  `schools.js` érintett iskolái. 2026-12-01-én ezzel készült a teljes frissítés
  (a v3.58-as adatból `18` + `21` + `19` tartalmilag ugyanazt adja).

- `21-apply-board-offsets.js` — **a megállónkénti menetidők (offset) a PDF-táblák
  szerint** (a 19 ELŐTT kell futtatni). A user követelménye (2026-12-03): az app
  ugyanazt mutassa, mint a megállói tábla, ott pedig megállónként egyetlen, fix
  menetidő van (a PDF fejlécének "átlagos menetidő" sora). Forrás:
  `board-offsets-2026-12.txt` (kézzel átírva a PDF-ből, minden új PDF-nél frissíteni
  kell). A GTFS menetideje napszakfüggő, se a leggyakoribb, se a legrövidebb értéke
  nem egyezik mindenhol a PDF-fel, ezért NEM a GTFS-ből számoljuk. Ahol nincs PDF-sor
  (23U, 24, 8A visszafelé), ott a GTFS legrövidebb menetideje. Ismert apróság: a 4-es
  decemberi vasútállomási lapján néhány indulás (pl. 21:10, hétvégén 5:05) nem fér a
  fix menetidőbe; az app ott Jutaspuszta + 8 percet mutat.
  **Megjegyzés**: a `04-diff-veszprem.js` nem ismeri a `variantOf`-blokkokat
  (minden blokkot a teljes GTFS-irány összes menetével vet össze), ezért a
  változat-blokkoknál és a fő blokkjuknál pár "eltérést" mutat — ez várható.

- `20-generate-home-shapes.js` — a `home-shapes.js` (a HazaÚt-kártyák helyközi
  útvonal-vonalai a térképen) újragenerálása a helyközi GTFS `shapes.txt`-jéből
  (az app helyközi vonalainak minden menetéhez tartozó shape). **Minden helyközi
  feed-frissítéskor futtasd**, utána a `build-walk-graph.js`-t is. Előtte a fájl a
  2026-06-os (v2.4) állapotban maradt, ezért a térkép a 7361-est még az Iskola
  utcán felfelé rajzolta az ottani egyirányúsítás után is. 2026-12-01-én: helyközi
  feed 20261201–20270301, a Nemesvámos-i időpontokban egyetlen változás: a 7363-as
  19:40-es (nyári) tanszüneti menete megszűnt.

  **ELTÉRÉS A GTFS-TŐL (belvárosi építkezés, 2026-11-től ~1 évig):** a helyközi
  GTFS a Veszprém felé tartó meneteket még a régi "Veszprém, Színház" megállóhoz
  (hkir_558558_2) vezeti, hurokkal: Megyeház tér → balra a Színházhoz → le az Iskola
  utcán → vissza. A valóságban (user, 2026-12-01; a Volán saját térképe is így
  rajzolja) a busz a Megyeház téren jobbra fordul, és a helyiekkel közös ideiglenes
  "Megyeház tér (Petőfi Színház)" (SP2185) megállóban áll meg. Kézi felülírások:
  - `20-generate-home-shapes.js` `CUT_LOOPS`: kivágja a hurkot a shape-ekből;
  - `intercity-data.js`: a 6 haza irányú "Veszprém, Színház" megálló koordinátája
    47.091208, 17.907847, `citySpId` VBUSZ_SP2185 (a 09-es script a `stops`-ot
    nem bántja, így megmarad);
  - `data.js`: `_GTFS_CITY_STOP` → "Megyeház tér (Petőfi Színház)", plusz
    `_GTFS_CITY_STOP_WALK` (a 3-as/13-as a Petőfi Színház SP1630-nál, 189 m gyalog).
  Ha a Volán GTFS követi a terelést vagy vége az építkezésnek: mindhármat vissza
  (régi érték: 47.09187, 17.9061, VBUSZ_SP1670, "Petőfi Színház").

## Amit tudni kell / ne ess bele ugyanabba a hibába

- **Ne az "első GTFS-sor" legyen az időpont-referencia egy irányhoz** — előfordul,
  hogy egy GTFS trip egy plusz megállóval kezdődik az app modelljében szereplő
  "első megálló" előtt (pl. a 2-es busz Endrődi iránya valójában a Harmat
  utcáról indul, 1 perccel korábban, minden egyes indulásnál). Mindig a
  konkrét megálló-azonosítóra (`stop_id`/`spId`) horgonyozz, ne pozícióra.
- **Más peron-ID = más megálló**, akkor is, ha méterekre van a másiktól — soha
  ne cseréld/vond össze közelség alapján. Ha egy menetváltozat más peronról
  indul (vagy más megállósort jár), külön irány-blokk kell a `city-data.js`-ben
  a GTFS szerinti spId-kkel, `variantOf: "<fő irány direction-je>"` mezővel —
  a menetrend-ablak ezt a fő irány oszlopába sorolja (jegyzettel), a tervező
  pedig külön buszként, a saját megállólistájával számol. Példa: a 2-es hajnali
  menete (2026-12 óta minden nap 5:25) az Endrődi Sándor lakótelep SP1859-es
  peronjáról, Harmat utca nélkül (2026-11-04). A diff-scriptek ezt a blokkot
  is külön irányként látják. **Ökölszabály**: ha egy menet a vonal közepén
  indul vagy ér véget (pl. 13 hétvégén csak a Hotelig), az `variantOf`-blokk;
  ha a teljes útvonalat bejárja, csak egy plusz megállóval betér vagy egyet
  kihagy (pl. 18-as Valeo-betérés), az jegyzet (`{ t, n }`) a fő blokkban.
  Ha egy ilyen eltérés **100%-ban konzisztens** az összes trip-en, az valós
  hiányzó megálló, nem hiba a diffben — ha csak **egy kisebbség**-nél (kb.
  <20%) jelenik meg, az általában legit rövidített/alternatív útvonalváltozat,
  nem kell vele foglalkozni.
- A helyi feed `calendar_dates.txt`-je szuffixum-kódolt service_id-ket használ
  (`_HP`=hétköznap, `_SZ`=szombat-típus, `_VV`=vasárnap/ünnep-típus).
- A helyközi (országos) feed `calendar.txt` `service_desc` mezője emberi
  olvasható magyar szöveg (pl. "iskolai előadási napokon", "tanszünetben
  munkanapokon", "munkanapokon" — ez utóbbi **egész évben** fut, term-független).
- A `schedules.js`-ben lévő `window.SCHEDULES` objektumot **semelyik élő kód
  nem használja** — az `intercity-data.js` `INTERCITY_BUSES_FULL`-ja a
  ténylegesen futó adat (ezt olvassa a `data.js`).
- **Ellenőrizd, van-e két EGYMÁST KÖVETŐ (nem csak azonos nevű, hanem a
  megállólistában közvetlenül szomszédos) megálló, aminek a `stop_times.txt`
  szerint IDENTIKUS (másodpercre egyező) az indulási/érkezési ideje, miközben
  a `shape_dist_traveled` (vagy a megállók lat/lon koordinátája) szerint
  ténylegesen jelentős (>150-200 méteres) távolság van köztük.** Ez a nyers
  GTFS-forrás saját hibája/pontatlansága (nem a mi feldolgozó láncunké),
  2026-08-24-én a Csererdő↔Bakony Művek megállópárnál (3-as és 8-as busz,
  "Csererdő ▸ Haszkovó forduló felé" irány) találtuk meg: mindkét megálló
  `5:00:00`-kor volt rögzítve, miközben 663 méter (`shape_dist_traveled`)
  van köztük — ez a `city-planner.js` tervező-algoritmusában elrejtett egy
  hibás "0 perc = szinte ugyanaz a pont" feltételezést, ami feleslegesen
  bonyolult kerülő-útvonalakat engedett át olyankor, amikor a valódi direkt
  busz épp nem járt. **Ökölszabály**: egy városi busz kb. 20-25 km/h átlagos
  sebességgel kb. 170-200 métert tesz meg 30 másodperc alatt — ha két
  szomszédos megálló ennél távolabb van, de a menetrend szerint 0 a köztük
  eltelt idő, az szinte biztosan hibás forrásadat, kézzel javítandó a
  `city-data.js`-ben (`offset` mező +1, ld. a Csererdő/Bakony Művek javítást
  mintaként) — NEM a tervező-algoritmusban kompenzálandó.

## Mi NEM automatikus még

- A `city-data.js` (helyi buszok) frissítése **kézi jóváhagyást igényel** —
  a diff riportot át kell nézni. Az indulási időket 2026-12 óta a
  `19-apply-city-departures.js` írja (a riportját előbb át kell nézni), az
  útvonal-változásokat (megállólisták) viszont továbbra is kézi patch-script
  kezeli. Ez szándékos (a kézi átnézés fogta meg a Harmat utca-hiányt és egy
  saját anchor-hibát is).
- Az `intercity-data.js` **`stops` listája** (melyik fizikai megállókon halad
  át egy-egy route/dir) **szintén kézi kurálás**, a `09-regenerate-intercity.js`
  ezt SOSEM módosítja (csak a `trips`/idő adatokat generálja újra a meglévő
  `stops` lista alapján — ld. fent, 9. pont). Ez a "jó hír" a jövőbeli
  GTFS-frissítésekhez: **ha csak a MENETREND (idők, új/törölt indulások)
  változik**, elég újra futtatni a `05→06→07→09→10→11→12` láncot — a
  megálló-listát NEM kell újra manuálisan átvizsgálni. A `08-diff-intercity.js`
  jelzi, ha a friss GTFS-ben olyan eltérés van, ami arra utal, hogy egy route
  ténylegesen MÁS fizikai megállókon halad át, mint eddig (ritka, de
  előfordulhat) — csak EBBEN az esetben kell a 2026-08-21-i route-by-route
  átvizsgálási folyamatot (ld. `13-add-missing-stops.js` fejléce) megismételni,
  és csak az érintett route/dir-re, nem az egészre.
- A letöltési lépés (`curl`) nincs scriptbe rakva.
- A `veszprem/gtfs.zip` és `volanbusz/gtfs.zip` (és a kicsomagolt tartalmuk)
  nagy fájlok, nincsenek git alá véve — újra le kell tölteni, ha ez a mappa
  törlődik.
