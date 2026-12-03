// Writes CITY_BUSES_FULL blocks back to city-data.js in the file's existing per-block format.
// COMMENTS: comment lines re-inserted above specific blocks (key: id|direction).
const fs = require('fs');

const COMMENTS = {
  '2|Endrődi Sándor lakótelep ▸ Veszprém vasútállomás felé (hajnali járat)': [
    '// Hajnali menet (2026-12-es GTFS: minden nap 5:25): az Endrődi Sándor lakótelep',
    '// SP1859-es peronjáról indul (NEM a fenti irány SP1751-es peronjáról), és a Harmat',
    '// utcát nem érinti -- ezért külön blokk. A menetrend-ablak a variantOf-ban megadott',
    '// irány oszlopába sorolja be.',
  ],
  '13|Kádártai úti forduló ▸ Csererdő felé (Hotelig)': [
    '// 13-as hétvégi menetei (2026-12-es GTFS) csak a Kádártai úti forduló és a Hotel',
    '// között közlekednek -- külön variáns-blokk, hogy a tervező hétvégén ne ajánljon',
    '// 13-ast a Hotelen túlra. A menetrend-ablak a fő irány oszlopába sorolja be.',
  ],
  '13|Csererdő ▸ Kádártai úti forduló felé (Hotelről)': [
    '// Lásd fent: a 13-as hétvégi menetei a Hotelről indulnak.',
  ],
  '5|Tüzér utcai forduló ▸ Kádártai úti forduló felé': [
    '// Egyes menetek a Tüzér utcai fordulóról indulnak, nem a vasútállomásról (2026-12-es GTFS).',
  ],
  '5|Kádártai úti forduló ▸ Tüzér utcai forduló felé': [
    '// A késő esti menetek csak a Tüzér utcai fordulóig közlekednek.',
  ],
  '20|Sepsiszentgyörgy utca ▸ Veszprém autóbusz-állomás felé': [
    '// Két munkanapi menet a Sepsiszentgyörgy utcáról indul (2026-12-es GTFS).',
  ],
};

module.exports = function serialize(FILE, blocks, outFile) {
  const raw = fs.readFileSync(FILE, 'utf8');
  const EOL = raw.includes('\r\n') ? '\r\n' : '\n';
  const head = raw.slice(0, raw.indexOf('window.CITY_BUSES_FULL'));
  const fmtDeps = d => !Object.keys(d).length ? '{}' : '{ ' + Object.keys(d).sort((a, b) => a - b).map(h => `${h}: [${d[h].map(x => typeof x === 'object' ? `{ t: ${x.t}, n: '${x.n}' }` : x).join(', ')}]`).join(', ') + ' }';
  const q = s => JSON.stringify(s);
  const out = blocks.map(b => {
    const L = [...(COMMENTS[b.id + '|' + b.direction] || []), '{', `  id: ${q(b.id)},`, `  color: ${q(b.color)},`, `  label: ${q(b.label)},`, `  direction: ${q(b.direction)},`];
    if (b.variantOf) L.push(`  variantOf: ${q(b.variantOf)},`);
    L.push('  stops: [');
    for (const s of b.stops) L.push(`    { name: ${q(s.name)}, offset: ${s.offset}, lat: ${s.lat}, lon: ${s.lon}, spId: ${q(s.spId)} },`);
    L.push('  ],', '  departures: {');
    const dts = ['workday', 'schoolholiday', 'weekend'].filter(dt => b.departures[dt]);
    dts.forEach((dt, i) => L.push(`    ${dt}: ${fmtDeps(b.departures[dt])}${i < dts.length - 1 ? ',' : ''}`));
    L.push('  },');
    if (b.footnotes && !Object.keys(b.footnotes).length) L.push('  footnotes: {},');
    else if (b.footnotes) {
      L.push('  footnotes: {');
      const e = Object.entries(b.footnotes);
      e.forEach(([k, v], i) => L.push(`    ${q(k)}: ${q(v)}${i < e.length - 1 ? ',' : ''}`));
      L.push('  },');
    }
    L.push('},');
    return L.join(EOL);
  });
  fs.writeFileSync(outFile || FILE, head + 'window.CITY_BUSES_FULL = [' + EOL + EOL + out.join(EOL + EOL) + EOL + EOL + '];' + EOL);
};
