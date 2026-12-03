// Regenerates home-shapes.js (map polylines of the intercity lines, used by the HazaÚt
// route cards -- route-card.jsx picks the best-fitting one with BUS_UTILS.bestShape) from
// the VOLÁNBUSZ GTFS shapes.txt. Until 2026-12 this file was a June 2026 (v2.4) snapshot
// that was never refreshed, so the map still drew the 7361 up Iskola utca after the
// one-way change there.
//
// GTFS DEVIATION (belvárosi építkezés, 2026-11-től ~1 évig): the Dec 2026 feed's
// Veszprém-bound shapes still go Megyeház tér -> left to the old "Veszprém, Színház" stop
// -> down Iskola utca -> back to Megyeház tér. In reality (user, 2026-12-01; Volán's own
// map draws it the same way) the bus turns right at Megyeház tér and stops at the
// temporary "Megyeház tér (Petőfi Színház)" stop like the city buses. CUT_LOOPS removes
// that loop (the shape returns to the exact same point). The stop itself is overridden
// in intercity-data.js (Színház coords + citySpId SP2185). Drop both once Volán's GTFS
// follows the detour or the construction ends.
//
// Every distinct shape_id used by a trip of the app's intercity lines is written out.
// shapes.txt is ~380 MB, so it is streamed line by line.
//
// Run: node _gtfs_update/20-generate-home-shapes.js   (after 05/06, needs volanbusz/)
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { parseCsv } = require('./lib/csv');

const GTFS = path.join(__dirname, 'volanbusz');
// [minLat, maxLat, minLon, maxLon] -- a loop starting and ending at the same point inside
// the box is cut out
const CUT_LOOPS = [[47.0895, 47.0930, 17.9040, 17.9090]];
const inBox = ([la, lo], b) => la >= b[0] && la <= b[1] && lo >= b[2] && lo <= b[3];
function cutLoops(coords) {
  for (const box of CUT_LOOPS) {
    for (let i = 0; i < coords.length; i++) {
      if (!inBox(coords[i], box)) continue;
      for (let j = coords.length - 1; j > i; j--) {
        if (coords[j][0] === coords[i][0] && coords[j][1] === coords[i][1] && coords.slice(i, j + 1).every(c => inBox(c, box))) {
          coords.splice(i + 1, j - i); cutCount++; break;
        }
      }
    }
  }
  return coords;
}
let cutCount = 0;
const OUT = path.join(__dirname, '..', 'home-shapes.js');

global.window = {};
require(path.join(__dirname, '..', 'intercity-data.js'));
const lines = new Set(window.INTERCITY_BUSES_FULL.map(r => r.id));

const routeLine = {};
for (const r of parseCsv(path.join(GTFS, 'routes.txt'))) if (lines.has(r.route_short_name)) routeLine[r.route_id] = r.route_short_name;
const shapeLine = {}; // shape_id -> line
for (const t of parseCsv(path.join(GTFS, 'trips.txt'))) if (routeLine[t.route_id] && t.shape_id) shapeLine[t.shape_id] = routeLine[t.route_id];

(async () => {
  const pts = {}; // shape_id -> [[seq, lat, lon]]
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(GTFS, 'shapes.txt')) });
  let header = null;
  for await (const raw of rl) {
    const f = raw.replace(/"/g, '').split(',');
    if (!header) { header = Object.fromEntries(f.map((h, i) => [h.replace(/^﻿/, ''), i])); continue; }
    const id = f[header.shape_id];
    if (!shapeLine[id]) continue;
    (pts[id] = pts[id] || []).push([+f[header.shape_pt_sequence], +f[header.shape_pt_lat], +f[header.shape_pt_lon]]);
  }
  const out = {};
  for (const [id, arr] of Object.entries(pts).sort()) {
    const coords = cutLoops(arr.sort((a, b) => a[0] - b[0]).map(p => [p[1], p[2]]));
    const list = out[shapeLine[id]] = out[shapeLine[id]] || [];
    if (!list.some(c => JSON.stringify(c) === JSON.stringify(coords))) list.push(coords);
  }
  const missing = [...lines].filter(l => !out[l]);
  if (missing.length) throw new Error('Nincs shape ezekhez a vonalakhoz: ' + missing.join(', '));
  fs.writeFileSync(OUT, 'window.HOME_SHAPES=' + JSON.stringify(out) + ';\n');
  for (const [l, s] of Object.entries(out)) console.log(l, '→', s.length, 'shape');
  console.log('Kivágott hurok (Színház):', cutCount);
  console.log('Kiírva:', OUT);
})();
