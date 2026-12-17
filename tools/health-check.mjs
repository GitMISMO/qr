// QR Code Manager's daily health check for the Failure Watcher (CN-180).
//
//   node tools/health-check.mjs <qr folder> <QR-data folder> [now ISO]
//
// Reads the checked-out repositories (no keys, no network) and rewrites
// <QR-data>/data/health-report.json in the README "Failure Watcher" format, listing only what
// isn't fine. It runs the System Health checks that don't depend on one browser (the scan list
// phones read, scan counts that can't be read, the scan log going quiet, the scan log address).
// Page errors the page reported (QR-data health/errors.json, last 24 hours) are an amber 'pageErrors' problem (CN-501).
// A saved file over 70% of the save relay's 1 MB limit is a 'storage' problem and also fails the run (CN-281).
// What one open page sees (GitHub's hourly limit, a save relay answer, the old-codes move) stays
// on the page's System Health only. It never emails anyone or opens an issue.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DAY = 864e5;
const SYSTEM = 'QR Codes';
// CN-281 storage watch: 70% of the save relay's 1 MB limit
export const STORAGE_LIMIT = 716800;
const kb = n => Math.round(n / 1024).toLocaleString('en-US') + ' KB (' + n.toLocaleString('en-US') + ' bytes)';

const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const sortKeys = o => (o && typeof o === 'object' && !Array.isArray(o))
  ? Object.keys(o).sort().reduce((r, k) => (r[k] = sortKeys(o[k]), r), {}) : o;

// the same list index.html writes to data/routes.json (Site.routesFrom)
export function routesFrom(docs) {
  const out = {};
  Object.keys(docs).sort().forEach(id => { const c = docs[id]; if (!c || !c.dest) return;
    const r = { d: c.dest }; if (c.start) r.s = c.start; if (c.end) r.e = c.end; if (c.off) r.x = 1; out[id] = r; });
  return { codes: out };
}

// MISMO's day (Denver), as YYYY-MM-DD
const denverDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
// live = what index.html calls active or expiring soon: not turned off, started, not ended
const isLive = (c, day) => !c.off && (!c.start || c.start <= day) && (!c.end || c.end >= day);
const fmtD = t => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric', year: 'numeric' });

function lastCommit(repo, file) {
  try { const s = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%cI', '--', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); return s ? Date.parse(s) : 0; }
  catch { return 0; }
}

// every file this system saves: QR-data data/*.json (codes, monthly scan counts, this report)
// and the scan list in GitMISMO/qr. Returns the ones over STORAGE_LIMIT, biggest first.
export function storage({ qr, data }) {
  const files = [];
  const dir = path.join(data, 'data');
  try { fs.readdirSync(dir).filter(f => /\.json$/i.test(f)).forEach(f => files.push(['GitMISMO/QR-data data/' + f, path.join(dir, f)])); } catch (e) {}
  files.push(['GitMISMO/qr data/routes.json', path.join(qr, 'data', 'routes.json')]);
  return files.map(([name, f]) => { try { return { name, bytes: fs.statSync(f).size }; } catch (e) { return null; } })
    .filter(x => x && x.bytes > STORAGE_LIMIT).sort((a, b) => b.bytes - a.bytes);
}

export function check({ qr, data, now = Date.now() }) {
  const problems = [];
  const add = (key, name, level, note, details) => problems.push({ key, name, level, note, details });
  const day = denverDay(now);

  // storage watch (CN-281): a saved file near the save relay's 1 MB limit stops saving when it reaches it
  const big = storage({ qr, data });
  if (big.length)
    add('storage', 'Storage', 'red',
      big.map(b => b.name + ' is ' + kb(b.bytes)).join('; ') + ', over 70% of the save relay’s 1 MB limit. Saving it stops at 1 MB.',
      'Split the file, or move older entries into a file of their own (scan counts are already one file a month), before it reaches 1 MB.');

  // page errors (CN-501): the page reports errors on people's screens to the save relay, which keeps them in
  // QR-data health/errors.json { updated, errors: [{ sig, page, msg, src, line, col, ver, first, last, count }] }
  let errs = [];
  try { const j = readJson(path.join(data, 'health', 'errors.json')); errs = (Array.isArray(j.errors) ? j.errors : []).filter(e => e && Date.parse(e.last) > now - DAY); } catch (e) {}
  if (errs.length) {
    errs.sort((a, b) => String(b.last).localeCompare(String(a.last)));
    add('pageErrors', 'Page Errors', 'amber',
      plural(errs.length, 'error') + ' shown on people’s screens in the QR Code Manager in the last 24 hours, latest: ' + String(errs[0].msg).slice(0, 120) + '.',
      errs.slice(0, 10).map(e => (e.page || '?') + ': ' + String(e.msg).slice(0, 120) + ' (' + (e.src || 'no file') + ':' + (e.line || 0) + ', x' + (e.count || 1) + ', last ' + e.last + ')').join('\n') +
      '\nFull list: GitMISMO/QR-data health/errors.json.');
  }

  // the scan log address (CONFIG.scanLogUrl in index.html)
  const html = fs.readFileSync(path.join(qr, 'index.html'), 'utf8');
  const m = html.match(/scanLogUrl:\s*"([^"]*)"/);
  if (!m || !m[1].trim())
    add('scanlog-url', 'QR Scan Log Address', 'red', 'Scans aren’t being counted: the QR Scan Log flow’s address is missing from the QR Code Manager page.',
      'CONFIG.scanLogUrl in GitMISMO/qr index.html is empty. Put the QR Scan Log flow’s HTTP address there.');

  // the saved codes
  let docs = null;
  try { const j = readJson(path.join(data, 'data', 'codes.json')); docs = j && j.docs && typeof j.docs === 'object' ? j.docs : null; } catch (e) {}
  if (!docs) {
    add('codes', 'Saved QR Codes', 'red', 'The saved QR codes can’t be read, so the QR Code Manager can’t show or change them.',
      'GitMISMO/QR-data data/codes.json is missing or isn’t valid JSON with a "docs" list.');
    return problems;
  }
  const codes = Object.values(docs).filter(c => c && c.id);

  // the scan list phones read: data/routes.json in GitMISMO/qr must match the saved codes
  let have = null;
  try { have = readJson(path.join(qr, 'data', 'routes.json')).codes || {}; } catch (e) {}
  const want = routesFrom(docs).codes;
  const justSaved = now - lastCommit(data, 'data/codes.json') < 30 * 60e3;   // a save the page is still publishing
  if (!justSaved && (!have || JSON.stringify(sortKeys(have)) !== JSON.stringify(sortKeys(want)))) {
    const ids = [...new Set([...Object.keys(want), ...Object.keys(have || {})])]
      .filter(id => JSON.stringify(sortKeys(want[id])) !== JSON.stringify(sortKeys((have || {})[id]))).sort();
    add('routes', 'Scan List Phones Read', 'red',
      'The scan list phones read is behind the saved QR codes, so a scan may follow an old link or old dates.',
      (have ? 'GitMISMO/qr data/routes.json differs from QR-data data/codes.json for ' + ids.slice(0, 20).join(', ') + (ids.length > 20 ? ' and ' + (ids.length - 20) + ' more' : '') + '.'
        : 'GitMISMO/qr data/routes.json is missing or isn’t valid JSON.') +
      ' Opening the QR Code Manager as an editor rewrites it (System Health has Try Again).');
  }

  // scan counts: data/scans-YYYY-MM.json, written by the QR Scan Log flow
  const bad = [], scans = [];
  for (const f of fs.readdirSync(path.join(data, 'data')).filter(f => /^scans-\d{4}-\d{2}\.json$/i.test(f)).sort()) {
    try { const j = readJson(path.join(data, 'data', f)); if (!Array.isArray(j.list)) throw 0;
      j.list.forEach(s => { const at = s && (typeof s.at === 'number' ? s.at : Date.parse(s.at)); if (isFinite(at)) scans.push(at); }); }
    catch (e) { bad.push(f.slice(6, 13)); }
  }
  if (bad.length)
    add('scans', 'Scan Counts', 'amber', 'Scan counts for ' + bad.join(', ') + ' can’t be read, so Scan Activity is missing them.',
      'GitMISMO/QR-data data/scans-' + bad[0] + '.json (and any others listed) isn’t valid JSON with a "list".');

  // the scan log going quiet: no scan for 30 days while a code over 30 days old is live
  if (!bad.length && m && m[1].trim()) {
    const old = now - 30 * DAY;
    const live = codes.filter(c => isLive(c, day) && (c.created || 0) < old);
    const last = scans.length ? Math.max(...scans) : 0;
    if (live.length && last < old)
      add('scanlog', 'QR Scan Log', 'red',
        (last ? 'No QR scan recorded since ' + fmtD(last) : 'No QR scans recorded at all') + ', though ' + live.length + (live.length === 1 ? ' code has' : ' codes have') +
        ' been live for over 30 days. The QR Scan Log flow may have stopped running.',
        'Scan one of the live codes (' + live.slice(0, 5).map(c => c.id).join(', ') + '). If it doesn’t show in Scan Activity after a reload, open the QR Scan Log flow in Power Automate and turn it back on or fix it.');
  }
  return problems;
}

export function report({ qr, data, now = Date.now() }) {
  const file = path.join(data, 'data', 'health-report.json');
  let prev = {};
  try { (readJson(file).problems || []).forEach(p => { if (p && p.key) prev[p.key] = p; }); } catch (e) {}
  const at = new Date(now).toISOString();
  const problems = check({ qr, data, now }).map(p => ({ ...p, since: (prev[p.key] && prev[p.key].since) || at }));
  const rep = { system: SYSTEM, checkedAt: at, problems };
  fs.writeFileSync(file, JSON.stringify(rep, null, 2) + '\n');
  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [qr, data, when] = process.argv.slice(2);
  if (!qr || !data) { console.error('usage: node tools/health-check.mjs <qr folder> <QR-data folder> [now ISO]'); process.exit(2); }
  const rep = report({ qr, data, now: when ? Date.parse(when) : Date.now() });
  console.log(rep.problems.length ? rep.problems.map(p => p.level.toUpperCase() + '  ' + p.name + ': ' + p.note).join('\n') : 'All fine: no problems to report.');
  // a file near the 1 MB limit also fails the run (after the report is written), so the Failure Watcher sees it either way
  const st = rep.problems.find(p => p.key === 'storage');
  if (st) { console.error('::error::Storage: ' + st.note); process.exitCode = 1; }
}
