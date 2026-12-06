// Opens the QR Code Manager in a headless browser in its preview mode (made-up sample codes,
// kept in the browser's own storage), so it can be checked without touching MISMO's data.
// Nothing here reaches MISMO except reading the live shared Back helper (/assets/back.js).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* CN-281 date-proof tests: QR_TEST_NOW (any date Date.parse reads) sets the clock for the whole run, in
   Node (Date.now() and new Date()) and in every page opened (clock installed at that time, still
   ticking). tests/dates.js runs the checks with it at a month's last day and at Dec 31. */
const TEST_NOW = process.env.QR_TEST_NOW ? Date.parse(process.env.QR_TEST_NOW) : NaN;
if (process.env.QR_TEST_NOW && !isFinite(TEST_NOW)) throw new Error('QR_TEST_NOW is not a date: ' + process.env.QR_TEST_NOW);
if (isFinite(TEST_NOW) && !global.__QR_CLOCK) {
  const Real = Date, off = TEST_NOW - Real.now();
  global.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }
    static now() { return Real.now() + off; }
  };
  global.__QR_CLOCK = true;
}
/* every test page's clock: fake timers (so a check can run time forward), starting at QR_TEST_NOW or now */
const installClock = page => page.clock.install(isFinite(TEST_NOW) ? { time: Date.now() } : undefined);

/* CN-238: anything the page safety list (Content-Security-Policy) blocks becomes a page error, so a
   check fails if the list stops something the page needs. */
const CSP_WATCH = () => document.addEventListener('securitypolicyviolation', e => {
  const what = 'Page safety list blocked ' + (e.blockedURI || 'an inline item') + ' (' + e.violatedDirective + ')';
  setTimeout(() => { throw new Error(what); });
});

async function open(opts = {}) {
  const browser = opts.browser || await chromium.launch();
  const page = await browser.newPage({ viewport: { width: opts.w || 1440, height: opts.h || 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.addInitScript(CSP_WATCH);
  if (isFinite(TEST_NOW)) await installClock(page);
  await page.route('**/*', async r => {
    const u = r.request().url();
    if (u.includes('/assets/back.js')) return r.fulfill({ contentType: 'application/javascript', body: await backJs() });
    if (u.startsWith('http://qr.test/qr/')) return r.fulfill({ body: fs.readFileSync(path.join(ROOT, 'index.html')), contentType: 'text/html' });
    if (u.startsWith('http://qr.test')) return r.fulfill({ status: 404, body: '' });
    return r.abort();
  });
  await page.goto('http://qr.test/qr/' + (opts.hash || ''));
  await page.waitForTimeout(opts.settle || 1500);
  return { browser, page, errs, close: () => opts.browser ? page.close() : browser.close() };
}

/* The shared Back-button helper (resources.mismo.org/assets/back.js) is tested as it is live:
   MISMO_BACK can point at a local copy instead (for trying a change before it is published). */
let BACK = null;
async function backJs() {
  if (BACK !== null) return BACK;
  try {
    if (process.env.MISMO_BACK) BACK = fs.readFileSync(process.env.MISMO_BACK, 'utf8');
    else { const r = await fetch('https://resources.mismo.org/assets/back.js'); BACK = r.ok ? await r.text() : ''; }
  } catch (e) { BACK = ''; }
  return BACK;
}

module.exports = { open, ROOT, backJs, CSP_WATCH, installClock };
