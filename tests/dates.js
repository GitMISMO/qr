// CN-281 date-proof run: the checks again with the clock at the last day of this month, at Dec 31 and at
// the end of next February (all at 11:30 PM), so no check can depend on today's date, month, year or which month is open.
//   node tests/dates.js        (npm run test:dates)
const { spawnSync } = require('child_process');
const path = require('path');
const d = new Date(), pad = n => String(n).padStart(2, '0');
const monthEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0);
const day = x => x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()) + 'T23:30:00';
const when = [...new Set([day(monthEnd), d.getFullYear() + '-12-31T23:30:00', day(new Date(d.getFullYear() + 1, 2, 0))])];
let bad = 0;
for (const at of when) {
  console.log('\nClock at ' + at + ' (this computer\'s time zone):');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'run.js'), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, QR_TEST_NOW: at } });
  if (r.status !== 0) bad++;
}
process.exit(bad ? 1 : 0);
