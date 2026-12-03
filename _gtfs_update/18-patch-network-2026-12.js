// Kézi, egyszeri patch: a 2026-12-01-től érvényes városi GTFS (feed_version 20261126-1)
// hálózati változásai a city-data.js megállólistáiban. NEM idempotens -- a frissítés
// előtti city-data.js-re (v3.58) kell futtatni, utána a 19-apply-city-departures.js
// tölti ki az indulásokat.
//
// - 1-es: munkanapokon Dózsavároson át (Ranolder tér, Patak tér, Dózsa György tér,
//   Avar utca, Juhar utca) megy a Valeóhoz; hétvégén nem jár.
// - 1A (új): a régi 1-es útvonal (Harmat utca, Völgyhíd tér, Pápai út) -- az eddigi
//   1-es megállólistái változatlanul.
// - 13: Kádártai úti forduló <-> Csererdő (Harmat utca, Pápai út, Avar utca, Ipar
//   utca, Fórum, Házgyár); hétvégén csak Kádártai úti forduló <-> Hotel, vasárnap
//   -> külön variantOf-blokk.
// - 12 -> 18A (ugyanaz a körjárat), és az autóbusz-állomáson az SP1858-as beállóra érkezik.
// - variantOf-blokkok a vonal közepén induló/végződő menetekhez: 5 (Tüzér utcai
//   forduló felől és felé), 20 (Sepsiszentgyörgy utcáról), 2 (az utolsó esti menet
//   Endrődi után csak a Komakút térig megy).
//
// Új megállólisták: a GTFS legtöbb menetet számláló, pontosan egyező megállósora;
// offset = a menetek leggyakoribb menetideje az első megállótól; koordináta = az app
// meglévő peronadata, ha az spId már szerepel benne, különben a GTFS-é.
//
// Futtatás: node _gtfs_update/18-patch-network-2026-12.js
const path = require('path');
const { parseCsv } = require('./lib/csv');
const serialize = require('./lib/serialize-city-data');

const GTFS = path.join(__dirname, 'veszprem');
const FILE = path.join(__dirname, '..', 'city-data.js');

const stops = {}; for (const s of parseCsv(path.join(GTFS, 'stops.txt'))) stops[s.stop_id] = s;
const routeName = {}; for (const r of parseCsv(path.join(GTFS, 'routes.txt'))) routeName[r.route_id] = r.route_short_name;
const st = {}; for (const s of parseCsv(path.join(GTFS, 'stop_times.txt'))) (st[s.trip_id] = st[s.trip_id] || []).push(s);
const mm = t => { const [a, b] = t.split(':'); return +a * 60 + +b; };
const trips = parseCsv(path.join(GTFS, 'trips.txt')).map(t => ({ ...t, line: routeName[t.route_id], seq: st[t.trip_id].sort((a, b) => a.stop_sequence - b.stop_sequence) }));

global.window = {};
require(FILE);
const blocks = window.CITY_BUSES_FULL.map(b => ({ ...b }));
const appCoord = {};
for (const b of blocks) for (const s of b.stops) if (!appCoord[s.spId]) appCoord[s.spId] = { lat: s.lat, lon: s.lon };

function stopsFromPattern(line, firstStop, lastStop) {
  const cand = trips.filter(t => t.line === line && t.seq[0].stop_id === firstStop && t.seq.at(-1).stop_id === lastStop);
  const byKey = {};
  for (const t of cand) { const k = t.seq.map(x => x.stop_id).join(','); (byKey[k] = byKey[k] || []).push(t); }
  const best = Object.entries(byKey).sort((a, b) => b[1].length - a[1].length)[0];
  if (!best) throw new Error(`Nincs ${line} menet: ${firstStop} -> ${lastStop}`);
  const [key, group] = best;
  return key.split(',').map((id, i) => {
    const counts = {};
    for (const t of group) { const d = mm(t.seq[i].departure_time) - mm(t.seq[0].departure_time); counts[d] = (counts[d] || 0) + 1; }
    const offset = +Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const c = appCoord['VBUSZ_' + id] || { lat: +stops[id].stop_lat, lon: +stops[id].stop_lon };
    return { name: stops[id].stop_name.trim(), offset, lat: c.lat, lon: c.lon, spId: 'VBUSZ_' + id };
  });
}
const empty = () => ({ workday: {}, schoolholiday: {}, weekend: {} });
const find = (id, dirStart) => { const i = blocks.findIndex(b => b.id === id && b.direction.startsWith(dirStart)); if (i < 0) throw new Error(`Nem található: ${id} | ${dirStart}`); return i; };
function addVariant(id, mainDir, direction, stopList, footnotes) {
  const i = blocks.findIndex(b => b.id === id && b.direction === mainDir);
  if (i < 0) throw new Error(`Nem található: ${id} | ${mainDir}`);
  const m = blocks[i];
  blocks.splice(i + 1, 0, { id, color: m.color, label: m.label, direction, variantOf: mainDir, stops: stopList, departures: empty(), footnotes });
}

// 1A = a régi 1-es útvonal
const blocks1A = blocks.filter(b => b.id === '1').map(b => ({ ...b, id: '1A', color: '#94C7D6', label: '1A busz', departures: empty(), footnotes: undefined }));
// 1-es Dózsavároson át
const i1a = find('1', 'Veszprém vasútállomás'), i1b = find('1', 'Valeo, főporta');
blocks[i1a] = { ...blocks[i1a], direction: 'Veszprém vasútállomás ▸ Dózsaváros - Valeo, főporta felé', stops: stopsFromPattern('1', 'SP1632', 'SP1866'), departures: empty() };
blocks[i1b] = { ...blocks[i1b], direction: 'Valeo, főporta ▸ Dózsaváros - Veszprém vasútállomás felé', stops: stopsFromPattern('1', 'SP1866', 'SP1860'), departures: empty() };
blocks.splice(Math.max(i1a, i1b) + 1, 0, ...blocks1A);

// 13: Kádártai úti forduló <-> Csererdő, hétvégén csak a Hotelig
const i13a = find('13', 'Kádártai úti forduló'), i13b = find('13', 'Juhar utca');
const base13 = blocks[i13a];
const s13out = stopsFromPattern('13', 'SP1675', 'SP1635');
const hotelOut = s13out.find(s => s.name === 'Hotel').spId.slice(6);
const hotelIn = trips.find(t => t.line === '13' && stops[t.seq[0].stop_id].stop_name === 'Hotel').seq[0].stop_id;
const dir13out = 'Kádártai úti forduló ▸ Csererdő felé', dir13in = 'Csererdő ▸ Kádártai úti forduló felé';
// Same key and text in both directions -> the timetable legend shows it once
const weekend13 = { H: 'csak vasár- és munkaszüneti napokon, csak a Kádártai úti forduló és a Hotel között közlekedik / runs only on Sundays and public holidays, only between "Kádártai úti forduló" and "Hotel"' };
const mk13 = (direction, stopList, extra = {}) => ({ id: '13', color: base13.color, label: base13.label, direction, stops: stopList, departures: empty(), ...extra });
blocks.splice(Math.min(i13a, i13b), 2,
  mk13(dir13out, s13out),
  mk13(dir13out + ' (Hotelig)', stopsFromPattern('13', 'SP1675', hotelOut), { variantOf: dir13out, footnotes: weekend13 }),
  mk13(dir13in, stopsFromPattern('13', 'SP1635', 'SP1882')),
  mk13(dir13in + ' (Hotelről)', stopsFromPattern('13', hotelIn, 'SP1882'), { variantOf: dir13in, footnotes: weekend13 }));

// 12 -> 18A, érkezés az SP1858-as beállóra
for (const b of blocks) if (b.id === '12') Object.assign(b, { id: '18A', color: '#9BA608', label: '18A busz' });
const b18A = blocks.find(b => b.id === '18A');
const s18A = stopsFromPattern('18A', b18A.stops[0].spId.slice(6), 'SP1858');
b18A.stops = [...b18A.stops.slice(0, -1), s18A.at(-1)];

// 5: Tüzér utcai fordulóról induló, illetve odáig közlekedő menetek
const d5out = 'Veszprém vasútállomás ▸ Kádártai úti forduló felé', d5in = 'Kádártai úti forduló ▸ Veszprém vasútállomás felé';
const tuzerOutEnd = trips.find(t => t.line === '5' && t.seq[0].stop_id === 'SP1676').seq.at(-1).stop_id;
addVariant('5', d5out, 'Tüzér utcai forduló ▸ Kádártai úti forduló felé', stopsFromPattern('5', 'SP1676', tuzerOutEnd), { T: 'Tüzér utcai fordulóról indul / Starts at "Tüzér utcai forduló"' });
const main5in = blocks.find(b => b.id === '5' && b.direction === d5in);
const tuzerInEnd = trips.find(t => t.line === '5' && t.seq[0].stop_id === main5in.stops[0].spId.slice(6) && stops[t.seq.at(-1).stop_id].stop_name === 'Tüzér utcai forduló').seq.at(-1).stop_id;
addVariant('5', d5in, 'Kádártai úti forduló ▸ Tüzér utcai forduló felé', stopsFromPattern('5', main5in.stops[0].spId.slice(6), tuzerInEnd), { T: 'Tüzér utcai fordulóig közlekedik / Runs only to "Tüzér utcai forduló"' });
delete main5in.footnotes;

// 20: Sepsiszentgyörgy utcáról induló menetek
const d20in = 'Szabadságpuszta, Laci-major ▸ Veszprém autóbusz-állomás felé';
const main20in = blocks.find(b => b.id === '20' && b.direction === d20in);
const end20 = main20in.stops.at(-1).spId.slice(6);
const start20 = trips.find(t => t.line === '20' && t.seq.at(-1).stop_id === end20 && t.seq[0].stop_id !== main20in.stops[0].spId.slice(6)).seq[0].stop_id;
addVariant('20', d20in, 'Sepsiszentgyörgy utca ▸ Veszprém autóbusz-állomás felé', stopsFromPattern('20', start20, end20), { S: 'Sepsiszentgyörgy utcától közlekedik / Starts at "Sepsiszentgyörgy utca"' });

// 2: az utolsó esti menet (vasútállomás 21:40) Endrődi után csak a Komakút térig megy --
// ezt a szakaszt a 19-es script "tail" szabálya tölti ebbe a blokkba
const d2in = 'Endrődi Sándor lakótelep ▸ Veszprém vasútállomás felé';
const tail2 = stopsFromPattern('2', 'SP1856', 'SP1668');
const k2 = tail2.findIndex(s => s.spId === 'VBUSZ_SP1751');
addVariant('2', d2in, 'Endrődi Sándor lakótelep ▸ Komakút tér / Pannon Egyetem felé (késő esti)',
  tail2.slice(k2).map(s => ({ ...s, offset: s.offset - tail2[k2].offset })),
  { K: 'Komakút térig közlekedik / Runs only to "Komakút tér"' });

// Jelölések egységesítése a PDF szerint (2026-12-03): a 8-as Csererdő felől is "V"
// (eddig "N"), a 6-os Haszkovó felől kisbetűs "o" (mint visszafelé és a 21-esnél); a nem
// használt magyarázatok (6-os "V", 8-as "A" Iskola utcáig) törölve
const remark = (b, from, to) => {
  for (const dt of Object.keys(b.departures)) for (const arr of Object.values(b.departures[dt]))
    arr.forEach((x, i) => { if (typeof x === 'object' && x.n === from) arr[i] = { ...x, n: to }; });
};
const b8out = blocks.find(b => b.id === '8' && b.direction.startsWith('Haszkovó'));
const b8in = blocks.find(b => b.id === '8' && b.direction.startsWith('Csererdő'));
b8in.footnotes = { V: b8out.footnotes.V };
remark(b8in, 'N', 'V');
delete b8out.footnotes.A;
const b6out = blocks.find(b => b.id === '6' && b.direction.startsWith('Haszkovó'));
delete b6out.footnotes.V;
remark(b6out, 'O', 'o');

serialize(FILE, blocks);
console.log('Kész:', blocks.length, 'irány-blokk. Következő lépés: node _gtfs_update/19-apply-city-departures.js');
