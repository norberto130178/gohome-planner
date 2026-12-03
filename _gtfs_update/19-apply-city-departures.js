// Regenerates the departures of EVERY city-data.js block from the city GTFS (the stop
// lists are not touched -- route changes go through a manual patch script like 18-...).
//
// Trip -> block: each GTFS trip goes to the block of the same line that shares the most
// stop ids with it (tie: the block with fewer stops the trip doesn't serve). This is what
// makes variantOf blocks work: e.g. the 2's early trip from the SP1859 platform lands in
// the "(hajnali járat)" block, the 13's weekend Hotel trips in the "(Hotelig)" block.
// Departure minute = trip time at the block's first shared stop minus that stop's offset.
//
// Notes:
// - variantOf block: its own route footnote key on every departure (+ 'v' for
//   Sunday-only weekend trips where the block has a separate 'V' footnote)
// - EXTRA_STOP_NOTE / SKIP_STOP_NOTE lines: rule-based from the trip's stops
// - otherwise an unchanged minute keeps its existing note; a NEW minute that may need a
//   note (variant route, Saturday/Sunday-only) is reported, not guessed
// - day-shifted copies of one trip (two departures within 10 min that never run on the
//   same date, e.g. line 1 6:48 vs 6:53) -> only the one valid on more dates is kept,
//   unless PDF_PREFER names the one the official PDF timetable shows (the GTFS seems to
//   keep stale times on a few dates; the PDF posted at the stops is authoritative)
//
// Run: node _gtfs_update/19-apply-city-departures.js          (report only)
//      node _gtfs_update/19-apply-city-departures.js --write  (writes city-data.js)
// Afterwards: 17-verify-city-stops.js, 14, 15, _tmp_geocoding/build-walk-graph.js.
const path = require('path');
const { parseCsv } = require('./lib/csv');
const { bucketForDates } = require('./lib/calendar');
const serialize = require('./lib/serialize-city-data');

const WRITE = process.argv.includes('--write');
const GTFS = path.join(__dirname, 'veszprem');
const FILE = path.join(__dirname, '..', 'city-data.js');

// Lines whose extra-stop trips (detour into Valeo) get a fixed note letter
const EXTRA_STOP_NOTE = { '18': 'V' };
// Lines whose trips skipping a stop get the block's footnote about it
const SKIP_STOP_NOTE = { '8': { stop: 'Valeo, főporta' } };
// Day-variant pairs where the official PDF (vbusz.hu menetrend-20261201.pdf) shows the
// variant valid on FEWER dates: "line|first stop of the block|bucket" -> "H:MM" to keep.
// Re-check against the PDF at every feed update and delete stale entries.
const PDF_PREFER = {
  '1|Veszprém vasútállomás|schoolholiday': '6:53', // GTFS: 6:48 on 12-21/22, 6:53 on 12-23
  '5|Veszprém vasútállomás|schoolholiday': '5:51', // GTFS: 5:56 on 12-21/22, 5:51 on 12-23
};

const svcDates = {};
for (const r of parseCsv(path.join(GTFS, 'calendar_dates.txt'))) {
  const set = svcDates[r.service_id] = svcDates[r.service_id] || new Set();
  if (r.exception_type === '1') set.add(r.date); else if (r.exception_type === '2') set.delete(r.date);
}
const routeName = {}; for (const r of parseCsv(path.join(GTFS, 'routes.txt'))) routeName[r.route_id] = r.route_short_name;
const st = {}; for (const s of parseCsv(path.join(GTFS, 'stop_times.txt'))) (st[s.trip_id] = st[s.trip_id] || []).push(s);
const mm = t => { const [a, b] = t.split(':'); return +a * 60 + +b; };
const fmt = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

global.window = {};
require(FILE);
const blocks = window.CITY_BUSES_FULL.map(b => ({ ...b }));
const byLine = {}; blocks.forEach((b, i) => (byLine[b.id] = byLine[b.id] || []).push(i));

// gen[blockIndex][bucket][minute] = { sat, sun, variant, extra, trip: [stop_id], dates }
const gen = blocks.map(() => ({ workday: {}, schoolholiday: {}, weekend: {} }));
for (const t of parseCsv(path.join(GTFS, 'trips.txt'))) {
  const line = routeName[t.route_id];
  const dates = [...(svcDates[t.service_id] || [])];
  const bucket = bucketForDates(t.service_id, dates);
  if (bucket === 'special' || !byLine[line]) continue;
  const seq = st[t.trip_id].sort((a, b) => a.stop_sequence - b.stop_sequence);
  const ids = new Set(seq.map(x => 'VBUSZ_' + x.stop_id));
  let best = null;
  for (const bi of byLine[line]) {
    const b = blocks[bi], common = b.stops.filter(s => ids.has(s.spId)).length;
    const score = common * 1000 - (b.stops.length - common);
    if (!best || score > best.score) best = { bi, score, common };
  }
  const b = blocks[best.bi];
  const firstShared = b.stops.find(s => ids.has(s.spId));
  const lastShared = [...b.stops].reverse().find(s => ids.has(s.spId));
  const tm = seq.find(x => 'VBUSZ_' + x.stop_id === firstShared.spId);
  const e = addDep(best.bi, bucket, mm(tm.departure_time) - firstShared.offset, t, seq, dates);
  if (firstShared !== b.stops[0] || lastShared !== b.stops.at(-1) || ids.size > best.common) e.variant = true;
  if (ids.size > best.common) e.extra = true;
  // Tail: the trip runs on past its block's last stop exactly along a variantOf block that
  // starts there (2: the last evening trip goes on from Endrődi to Komakút tér only)
  const tIds = seq.map(x => 'VBUSZ_' + x.stop_id);
  for (const vi of byLine[line]) {
    const V = blocks[vi];
    if (vi === best.bi || !V.variantOf || V.stops[0].spId !== lastShared.spId) continue;
    const k = tIds.indexOf(V.stops[0].spId);
    if (k < 0 || tIds.slice(k).join() !== V.stops.map(x => x.spId).join()) continue;
    addDep(vi, bucket, mm(seq[k].departure_time) - V.stops[0].offset, t, seq, dates);
  }
}
function addDep(bi, bucket, rawMinute, t, seq, dates) {
  const minute = ((rawMinute % 1440) + 1440) % 1440;
  const g = gen[bi][bucket];
  const e = g[minute] = g[minute] || { sat: false, sun: false, variant: false, extra: false, trip: seq.map(x => x.stop_id), dates: new Set() };
  if (t.service_id.endsWith('_SZ')) e.sat = true;
  if (t.service_id.endsWith('_VV')) e.sun = true;
  for (const d of dates) e.dates.add(d);
  return e;
}

const report = [];
gen.forEach((byBucket, bi) => {
  for (const [dt, g] of Object.entries(byBucket)) {
    const mins = Object.keys(g).map(Number).sort((a, c) => a - c);
    for (let i = 0; i < mins.length; i++) for (let j = i + 1; j < mins.length && mins[j] - mins[i] <= 10; j++) {
      const a = g[mins[i]], c = g[mins[j]];
      if (!a || !c || [...a.dates].some(d => c.dates.has(d))) continue;
      const pref = PDF_PREFER[`${blocks[bi].id}|${blocks[bi].stops[0].name}|${dt}`];
      const [keep, drop] = pref === fmt(mins[i]) ? [mins[i], mins[j]]
        : pref === fmt(mins[j]) ? [mins[j], mins[i]]
        : a.dates.size >= c.dates.size ? [mins[i], mins[j]] : [mins[j], mins[i]];
      if (pref && fmt(keep) !== pref) report.push(`!! PDF_PREFER ${pref} nem található: ${blocks[bi].id} | ${blocks[bi].direction} | ${dt}`);
      report.push(`napfüggő változat elhagyva: ${blocks[bi].id} | ${blocks[bi].direction} | ${dt} ${fmt(drop)} (${g[drop].dates.size} nap) -> marad ${fmt(keep)} (${g[keep].dates.size} nap)`);
      delete g[drop];
    }
  }
});

blocks.forEach((b, bi) => {
  const newDeps = {};
  for (const dt of ['workday', 'schoolholiday', 'weekend']) {
    const appNote = {};
    for (const [h, arr] of Object.entries(b.departures[dt] || {})) for (const x of arr) appNote[+h * 60 + (typeof x === 'object' ? x.t : x)] = typeof x === 'object' ? x.n : null;
    const out = {};
    for (const m of Object.keys(gen[bi][dt]).map(Number).sort((a, c) => a - c)) {
      const e = gen[bi][dt][m];
      let note = m in appNote ? appNote[m] : null;
      if (b.variantOf) {
        const keys = Object.keys(b.footnotes || {}).filter(k => k !== 'V');
        note = (keys[0] || '') + (dt === 'weekend' && e.sun && !e.sat && b.footnotes && b.footnotes.V ? 'v' : '') || null;
      } else if (EXTRA_STOP_NOTE[b.id]) {
        note = e.extra ? EXTRA_STOP_NOTE[b.id] : null;
      } else if (SKIP_STOP_NOTE[b.id]) {
        const sp = b.stops.find(s => s.name === SKIP_STOP_NOTE[b.id].stop);
        const key = Object.keys(b.footnotes || {}).find(k => /Valeo/.test(b.footnotes[k]));
        note = sp && key && !e.trip.includes(sp.spId.replace(/^VBUSZ_/, '')) ? key : null;
      } else if (!(m in appNote)) {
        const why = [];
        if (e.variant) why.push('eltérő útvonal');
        if (dt === 'weekend' && e.sat !== e.sun) why.push(e.sat ? 'csak szombat' : 'csak vasárnap');
        if (why.length) report.push(`ÚJ, jelölendő? ${b.id} | ${b.direction} | ${dt} ${fmt(m)} | ${why.join(', ')}`);
      }
      (out[Math.floor(m / 60)] = out[Math.floor(m / 60)] || []).push(note ? { t: m % 60, n: note } : m % 60);
    }
    for (const [m, n] of Object.entries(appNote)) if (n && !(m in gen[bi][dt])) report.push(`megszűnt jelölt indulás: ${b.id} | ${b.direction} | ${dt} ${fmt(+m)} (${n})`);
    newDeps[dt] = out;
  }
  if (JSON.stringify(b.departures) !== JSON.stringify(newDeps)) report.push(`változik: ${b.id} | ${b.direction}`);
  if (!Object.values(newDeps).some(d => Object.keys(d).length)) report.push(`!! NINCS INDULÁS: ${b.id} | ${b.direction}`);
  b.departures = newDeps;
});

console.log(report.join('\n'));
if (WRITE) { serialize(FILE, blocks); console.log('city-data.js írva'); }
