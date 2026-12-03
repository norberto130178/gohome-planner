// Calendar settings of the current city GTFS snapshot -- update on every feed refresh
// (01-date-profile.js helps). Used by 03-extract-veszprem.js and 19-apply-city-departures.js.

// Last day of the school-term "_HP" service block (inclusive). 2026-12 feed: school term
// until 20261218, winter break (_K_HP) from 20261221.
const WORKDAY_CUTOFF = '20261218';

// Special days with their own one-off timetable (Christmas Eve, Christmas). A service that
// runs ONLY on these dates goes to the 'special' bucket, which the diff/apply scripts
// ignore -- otherwise its trips would be merged into the regular weekend timetable (they
// use "_VV" service ids). The app has no per-date timetable support yet.
const SPECIAL_DATES = new Set(['20261224', '20261225', '20261226']);

// 'workday' | 'schoolholiday' | 'weekend' | 'special'
function bucketForDates(serviceId, dates) {
  if (dates.length && dates.every(d => SPECIAL_DATES.has(d))) return 'special';
  if (serviceId.endsWith('_SZ') || serviceId.endsWith('_VV')) return 'weekend';
  const minDate = [...dates].sort()[0];
  return minDate && minDate <= WORKDAY_CUTOFF ? 'workday' : 'schoolholiday';
}

module.exports = { WORKDAY_CUTOFF, SPECIAL_DATES, bucketForDates };
