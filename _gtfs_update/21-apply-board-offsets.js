// Sets the stop offsets (minutes from the block's 0-offset stop) of every city-data.js
// block to what the timetable boards at the stops show: the "átlagos menetidő" rows of the
// official V-Busz PDF (board-offsets-2026-12.txt, transcribed by hand). The user wants the
// app to show exactly what the boards show (2026-12-03): one fixed travel time per stop, as
// printed in the PDF -- the GTFS has time-of-day dependent travel times instead.
//
// Per block: the board row (same line) that contains the block's stops in order (matched by
// name, from the 0-offset stop on) with the most matches; December rows beat "old" ones on
// a tie. offset = board(stop) - board(anchor). Stops missing from the row step on from the
// previous stop by the shortest GTFS travel time. Blocks with no row (23U, 24, ...) get the
// shortest GTFS travel times. Stops before the anchor (the 2's "Harmat utca" at -1) are left
// as they are. Offsets are kept non-decreasing.
//
// Pipeline: 18 -> 21 -> 19. Run BEFORE 19-apply-city-departures.js (19 derives departure minutes from the offsets):
//   node _gtfs_update/21-apply-board-offsets.js          (report only)
//   node _gtfs_update/21-apply-board-offsets.js --write
// Afterwards: 19 --write, 17, 14, 15.
const fs = require('fs');
const path = require('path');
const { parseCsv } = require('./lib/csv');
const serialize = require('./lib/serialize-city-data');

const WRITE = process.argv.includes('--write');
const GTFS = path.join(__dirname, 'veszprem');
const FILE = path.join(__dirname, '..', 'city-data.js');
const BOARD = path.join(__dirname, 'board-offsets-2026-12.txt');

// --- board rows ---
const rows = [];
for (const raw of fs.readFileSync(BOARD, 'utf8').split(/\r?\n/)) {
  const l = raw.trim();
  if (!l || l.startsWith('#')) continue;
  const m = l.match(/^@(\S+) (\S+)(.*)$/);
  if (m) { rows.push({ page: m[1], lines: m[2].split('+'), old: /\bold\b/.test(m[3]), skip: /\bskip\b/.test(m[3]), stops: [] }); continue; }
  rows.at(-1).stops = l.split(' | ').map(x => { const mm = x.match(/^(.*) (\d+)$/); return { name: mm[1], off: +mm[2] }; });
}

// --- shortest GTFS travel times ---
const routeName = {}; for (const r of parseCsv(path.join(GTFS, 'routes.txt'))) routeName[r.route_id] = r.route_short_name;
const st = {}; for (const s of parseCsv(path.join(GTFS, 'stop_times.txt'))) (st[s.trip_id] = st[s.trip_id] || []).push(s);
const hm = t => { const [a, b] = t.split(':'); return +a * 60 + +b; };
const tripsByLine = {};
for (const t of parseCsv(path.join(GTFS, 'trips.txt'))) {
  const seq = st[t.trip_id].sort((a, b) => a.stop_sequence - b.stop_sequence)
    .map(x => ({ sp: 'VBUSZ_' + x.stop_id, arr: hm(x.arrival_time), dep: hm(x.departure_time) }));
  (tripsByLine[routeName[t.route_id]] = tripsByLine[routeName[t.route_id]] || []).push(seq);
}
function gtfsMin(b, a, i) {
  let best = null;
  for (const seq of tripsByLine[b.id] || []) {
    const ia = seq.findIndex(x => x.sp === b.stops[a].spId);
    if (ia < 0) continue;
    const is = seq.findIndex((x, k) => k > ia && x.sp === b.stops[i].spId);
    if (is < 0) continue;
    const t = (i === b.stops.length - 1 ? seq[is].arr : seq[is].dep) - seq[ia].dep;
    if (best === null || t < best) best = t;
  }
  return best;
}

// --- apply ---
global.window = {};
require(FILE);
const blocks = window.CITY_BUSES_FULL.map(b => ({ ...b, stops: b.stops.map(s => ({ ...s })) }));

function matchRow(row, b, a) {
  // sequential name match of b.stops[a..] inside row.stops; returns board offset per block stop (or null)
  const start = row.stops.findIndex(s => s.name === b.stops[a].name);
  if (start < 0) return null;
  const res = new Array(b.stops.length).fill(null);
  let j = start;
  for (let i = a; i < b.stops.length; i++) {
    const k = row.stops.findIndex((s, x) => x >= j && s.name === b.stops[i].name);
    if (k < 0) continue;
    res[i] = row.stops[k].off - row.stops[start].off;
    j = k + 1;
  }
  return res;
}

const report = [];
let changed = 0;
for (const b of blocks) {
  const a = b.stops.findIndex(s => s.offset === 0);
  if (a < 0) { report.push(`!! nincs 0-s megálló: ${b.id} | ${b.direction}`); continue; }
  let best = null;
  for (const row of rows) {
    if (row.skip || !row.lines.includes(b.id)) continue;
    const res = matchRow(row, b, a);
    if (!res) continue;
    const n = res.filter(x => x !== null).length;
    if (!best || n > best.n || (n === best.n && best.row.old && !row.old)) best = { row, res, n };
  }
  const total = b.stops.length - a;
  if (best && best.n < Math.ceil(total * 0.6)) best = null;
  const before = b.stops.map(s => s.offset);
  const src = [];
  let prev = 0, prevIdx = a;
  for (let i = a + 1; i < b.stops.length; i++) {
    let v = best ? best.res[i] : null;
    if (v === null) {
      const g = gtfsMin(b, a, i), gp = prevIdx === a ? 0 : gtfsMin(b, a, prevIdx);
      v = g !== null && gp !== null ? prev + Math.max(0, g - gp) : b.stops[i].offset;
      src.push(b.stops[i].name);
    }
    b.stops[i].offset = Math.max(v, prev);
    prev = b.stops[i].offset; prevIdx = i;
  }
  const after = b.stops.map(s => s.offset);
  if (before.join() !== after.join()) changed++;
  report.push(`${b.id} | ${b.direction}: ${best ? 'PDF ' + best.row.page + (best.row.old ? ' (régi)' : '') : 'nincs PDF-sor -> GTFS-minimum'}` +
    `, végállomás ${before.at(-1)}' -> ${after.at(-1)}'` +
    (best && src.length ? ` | GTFS-ből: ${src.join(', ')}` : ''));
}
console.log(report.join('\n'));
console.log(`Változó blokk: ${changed}/${blocks.length}`);
if (WRITE) { serialize(FILE, blocks); console.log('city-data.js írva -- most futtasd a 19-et, majd 17, 14, 15'); }
