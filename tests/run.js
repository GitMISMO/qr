// QR Code Manager checks. Run with:  npm test   (or: node tests/run.js)
// The page is opened in its preview mode with made-up codes, so nothing real is read or changed.
// The run fails (exit code 1) if any check fails.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');
const { open, ROOT, backJs, CSP_WATCH, installClock } = require('./harness');

const results = [];
const only = process.argv.slice(2);
async function check(name, fn) {
  if (only.length && !only.some(o => name.toLowerCase().includes(o.toLowerCase()))) return;
  try { await fn(); results.push({ name, ok: true }); console.log('  PASS  ' + name); }
  catch (e) { results.push({ name, ok: false }); console.log('  FAIL  ' + name + '\n        ' + String(e.message).split('\n').join('\n        ')); }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }
const noErrors = errs => expect(!errs.length, 'Page errors:\n' + errs.join('\n'));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

(async () => {
  const browser = await chromium.launch();
  const opts = o => Object.assign({ browser }, o || {});
  const page = p => p.evaluate(() => (document.querySelector('nav button[data-hq][aria-current]') || {}).dataset?.hq || '');
  const panelOpen = p => p.evaluate(() => document.getElementById('panel').classList.contains('on'));
  const back = async p => { await p.evaluate(() => history.back()); await p.waitForTimeout(700); };
  const fwd = async p => { await p.evaluate(() => history.forward()); await p.waitForTimeout(700); };
  const menu = async (p, name) => { await p.click('nav button[data-hq="' + name + '"]'); await p.waitForTimeout(400); };

  /* 1. Every script in the page reads as valid JavaScript */
  await check('Every page script parses', async () => {
    const bad = []; const re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g; let m, i = 0;
    while ((m = re.exec(html))) { i++; try { new vm.Script(m[2], { filename: 'index.html script ' + i }); } catch (e) { bad.push('script ' + i + ': ' + e.message); } }
    expect(!bad.length, bad.join('\n'));
  });

  /* CN-238: the page safety list (Content-Security-Policy) is there, first in <head>, and names only
     the places this page uses. The run fails if it is missing or loosened. */
  await check('The page safety list (Content-Security-Policy) is there and names only what the page uses (CN-238)', async () => {
    const tags = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g) || [];
    expect(tags.length === 1, 'expected one Content-Security-Policy meta tag in index.html, found ' + tags.length);
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head.indexOf('Content-Security-Policy') > 0 && head.indexOf('Content-Security-Policy') < head.search(/<script|<link/), 'the safety list must come before any script or stylesheet');
    const csp = tags[0].match(/content="([^"]+)"/)[1], dir = {};
    csp.split(';').map(x => x.trim()).filter(Boolean).forEach(x => { const [k, ...v] = x.split(/\s+/); dir[k] = v; });
    const same = (k, want) => expect(JSON.stringify((dir[k] || []).slice().sort()) === JSON.stringify(want.slice().sort()), k + ' is "' + (dir[k] || []).join(' ') + '", expected "' + want.join(' ') + '"');
    same('default-src', ["'self'"]);
    same('script-src', ["'self'", "'unsafe-inline'"]);
    same('connect-src', ["'self'", 'https://rgvdi67cg27o5kcmiytcqbqnrm0hmztx.lambda-url.us-east-1.on.aws', 'https://default867e5d11bde4499fb45e61572f9f33.7c.environment.api.powerplatform.com']);
    same('object-src', ["'none'"]); same('frame-src', ["'none'"]); same('base-uri', ["'self'"]); same('form-action', ["'self'"]);
    expect(!/unsafe-eval|\*(?!\.)/.test(csp.replace(/https:\s/g, '')), 'no unsafe-eval and no bare * in the safety list');
    const flow = new URL(html.match(/scanLogUrl:\s*"([^"]+)"/)[1]).origin.replace(':443', '');
    expect(dir['connect-src'].includes(flow), 'the scan log flow (' + flow + ') must be in connect-src');
    const relay = new URL(html.match(/relayUrl:\s*"([^"]+)"/)[1]).origin;
    expect(dir['connect-src'].includes(relay), 'the save relay (' + relay + ') must be in connect-src');
  });

  /* 2. The opening page and the overview draw with no page errors */
  await check('Opens on Overview with no page errors', async () => {
    const t = await open(opts());
    expect(await page(t.page) === 'overview', 'opened on ' + await page(t.page));
    noErrors(t.errs); await t.close();
  });

  /* 3. Back and Forward (CN-033): the shared /assets/back.js, loaded right after session.js,
        never copied, and nothing of our own changes the browser's history */
  await check('Back: the shared helper is loaded once, right after the sign-in line', async () => {
    const tags = html.match(/<script src="\/assets\/back\.js"><\/script>/g) || [];
    expect(tags.length === 1, 'expected one back.js line, found ' + tags.length);
    const head = html.slice(0, html.indexOf('</head>'));
    const ses = head.indexOf('/assets/session.js'), bk = head.indexOf('<script src="/assets/back.js">');
    expect(ses > 0 && bk > ses && !/<script[\s>]/.test(head.slice(head.indexOf('</script>', ses) + 9, bk)), 'back.js must come straight after the session.js script in <head>');
    expect(!/pushState/.test(html), 'the page must not call history.pushState itself');
    expect(!fs.readdirSync(ROOT).some(f => /^back\.js$/i.test(f)), 'back.js must not be copied into this repository');
    expect((await backJs()).includes('MismoBack'), 'the live https://resources.mismo.org/assets/back.js did not load');
  });

  await check('Back: menu pages, Forward, the code panel, and a panel closed with its X', async () => {
    const t = await open(opts()), p = t.page;
    expect(await page(p) === 'overview', 'should open on Overview');
    await menu(p, 'codes'); await menu(p, 'scans');
    await back(p); expect(await page(p) === 'codes', 'Back from Scan Activity should return to All Codes, got ' + await page(p));
    await fwd(p); expect(await page(p) === 'scans', 'Forward should go to Scan Activity again, got ' + await page(p));
    await back(p); expect(await page(p) === 'codes', 'Back again should be All Codes');
    await p.click('#view .hqrow[data-open]'); await p.waitForTimeout(400);
    expect(await panelOpen(p), 'clicking a code should open its panel');
    await back(p);
    expect(!await panelOpen(p), 'Back should close the code panel');
    expect(await page(p) === 'codes', 'Back should stay on All Codes when it closes the panel, got ' + await page(p));
    await p.click('#view .hqrow[data-open]'); await p.waitForTimeout(400);
    expect(await panelOpen(p), 'the panel should open again');
    await p.click('#panel-x'); await p.waitForTimeout(500);
    expect(!await panelOpen(p), 'the X should close the panel');
    await back(p);
    expect(await page(p) === 'overview', 'after closing the panel with its X, Back should go straight to the page before (Overview), got ' + await page(p));
    expect(!await panelOpen(p), 'the panel should stay shut');
    expect(!/[?]/.test(p.url()), 'the address should not gain anything');
    noErrors(t.errs); await t.close();
  });

  await check('Back: on a phone, Back closes the open menu drawer first', async () => {
    const t = await open(opts({ w: 390, h: 800 })), p = t.page;
    await menu(p, 'codes');
    await p.click('#rail-hide'); await p.waitForTimeout(400);
    const drawer = () => p.evaluate(() => !document.body.classList.contains('railmini'));
    expect(await drawer(), 'the menu should open');
    await back(p);
    expect(!await drawer(), 'Back should close the menu drawer');
    expect(await page(p) === 'codes', 'and stay on All Codes, got ' + await page(p));
    await back(p);
    expect(await page(p) === 'overview', 'Back again should go to Overview, got ' + await page(p));
    noErrors(t.errs); await t.close();
  });

  /* 4. Someone scanning a code still lands on the scan page with no errors */
  await check('A scan (?c=) still works with the Back helper loaded', async () => {
    const t = await open(opts({ hash: '?c=BGLOSS' }));
    noErrors(t.errs); await t.close();
  });

  /* 5. CN-101: a scan of a live code on a phone shows only navy (#06202f) until the next page:
        no masthead, no white card. The live path is used (resources.mismo.org, served here). */
  const NAVY = 'rgb(6, 32, 47)';
  async function liveScan(code, routes, delay) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(CSP_WATCH);
    if (process.env.QR_TEST_NOW) await installClock(p);
    /* every frame the page draws is sampled until it leaves: background, and anything else visible */
    const seen = [];
    await p.exposeFunction('__note', s => { seen.push(s); });
    await p.addInitScript(() => {
      if (location.hostname !== 'resources.mismo.org') return;
      const look = () => {
        const h = document.documentElement, b = document.body;
        const vis = sel => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none'; };
        window.__note({ html: getComputedStyle(h).backgroundColor, body: b ? getComputedStyle(b).backgroundColor : '',
          mast: vis('.hqtop'), card: vis('.scancard'), spin: vis('.scanwait .spin'), text: b ? b.innerText.trim() : '' });
        requestAnimationFrame(look);
      };
      document.addEventListener('DOMContentLoaded', look);
    });
    let arrived = false;
    await p.route('**/*', async r => {
      const u = r.request().url();
      if (u.includes('/assets/back.js')) return r.fulfill({ contentType: 'application/javascript', body: await backJs() });
      if (u.startsWith('https://resources.mismo.org/qr/data/routes.json')) { await new Promise(z => setTimeout(z, delay));
        return routes ? r.fulfill({ contentType: 'application/json', body: JSON.stringify(routes) }) : r.fulfill({ status: 500, body: '' }); }
      if (u.startsWith('https://resources.mismo.org/qr/data/')) return r.fulfill({ status: 404, body: '' });
      if (u.startsWith('https://resources.mismo.org/qr/')) return r.fulfill({ body: fs.readFileSync(path.join(ROOT, 'index.html')), contentType: 'text/html' });
      if (u.startsWith('https://dest.test/')) { arrived = true; return r.fulfill({ contentType: 'text/html', body: '<body style="background:#06202f">next</body>' }); }
      return r.abort();
    });
    await p.goto('https://resources.mismo.org/qr/?c=' + code, { waitUntil: 'commit' });
    const t0 = Date.now();
    while (Date.now() - t0 < delay + 2500 && !p.url().startsWith('https://dest.test/')) await p.waitForTimeout(50);
    await p.waitForTimeout(300);
    return { p, ctx, errs, seen, arrived: () => arrived || p.url().startsWith('https://dest.test/') };
  }
  const live = { codes: { LIVE01: { d: 'https://dest.test/app', s: '2020-01-01' }, LATE01: { d: 'https://dest.test/app', s: '2099-01-01' } } };

  await check('A live scan on a phone: only navy, then the next page (CN-101)', async () => {
    const t = await liveScan('LIVE01', live, 0);
    expect(t.arrived(), 'should have gone on to the linked page');
    expect(t.seen.length > 0, 'no frames were sampled');
    const bad = t.seen.filter(s => s.html !== NAVY || s.body !== NAVY || s.mast || s.card || s.spin || s.text);
    expect(!bad.length, 'something other than plain navy was drawn: ' + JSON.stringify(bad[0]));
    noErrors(t.errs); await t.ctx.close();
  });

  await check('A slow live scan: a light spinner on navy after about a second, never a card (CN-101)', async () => {
    const t = await liveScan('LIVE01', live, 2200);
    expect(t.arrived(), 'should have gone on to the linked page');
    expect(t.seen.every(s => s.html === NAVY && !s.mast && !s.card && !s.text), 'something other than navy and the spinner was drawn: ' + JSON.stringify(t.seen.find(s => s.html !== NAVY || s.mast || s.card || s.text)));
    expect(t.seen.some(s => s.spin), 'the spinner never showed on a slow lookup');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('A code not active yet still shows its card under the masthead (CN-101)', async () => {
    const t = await liveScan('LATE01', live, 0);
    const end = await t.p.evaluate(() => ({ card: document.querySelector('.scancard h1')?.textContent || '', scan: document.documentElement.hasAttribute('data-scan'),
      mast: getComputedStyle(document.querySelector('.hqtop')).display !== 'none' }));
    expect(/Isn.t Active Yet/.test(end.card), 'expected the "not active yet" card, got ' + JSON.stringify(end));
    expect(!end.scan && end.mast, 'the card should be shown as before, with the masthead');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('A scan whose list will not load still shows the error card (CN-101)', async () => {
    const t = await liveScan('LIVE01', null, 0);
    const h = await t.p.evaluate(() => document.querySelector('.scancard h1')?.textContent || '');
    expect(/Didn.t Open/.test(h), 'expected the error card, got "' + h + '"');
    await t.ctx.close();
  });

  /* 6. CN-117: GitHub's hourly limit. The live editing path, signed in with a stand-in for the shared
        sign-in and a stand-in for MISMO's save relay (nothing real is read or changed). The page's
        clock is run forward to check the read timings, the hidden tab, and a forced 429. */
  const RELAY = 'https://rgvdi67cg27o5kcmiytcqbqnrm0hmztx.lambda-url.us-east-1.on.aws/';
  async function liveEditor(who, created, notes) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(CSP_WATCH);
    await installClock(p);
    const R = { docs: { LIVE01: { id: 'LIVE01', purpose: 'Booth Sign', forWhom: 'Events', by: 'T', placeType: 'Other', place: 'Booth', dest: 'https://dest.test/a',
      start: '2020-01-01', end: '', notes: notes || '', off: false, offReason: '', created: created || Date.now() - 2 * 864e5, history: [] } },
      routes: null, sha: 1, limited: false, calls: [] };
    R.routes = { codes: { LIVE01: { d: 'https://dest.test/a', s: '2020-01-01' } } };
    const session = `window.ResourcesSession={token:()=>'t',signIn:async()=>{},onChange(){},current:()=>({name:'Tester',email:'${who || 't@mismo.org'}'}),canEdit:()=>true,
      requireAccess:async()=>{document.documentElement.removeAttribute('data-rs-gate');}};`;
    await p.route('**/*', async r => {
      const u = r.request().url(), m = r.request().method();
      if (u.includes('/assets/session.js')) return r.fulfill({ contentType: 'application/javascript', body: session });
      if (u.includes('/assets/back.js')) return r.fulfill({ contentType: 'application/javascript', body: await backJs() });
      if (u.startsWith(RELAY)) {
        const what = u.slice(RELAY.length).split('?')[0];
        R.calls.push(m + ' ' + what);
        const json = (status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (R.limited === 'github') return json(403, { error: 'GITHUB', message: 'API rate limit exceeded for user ID 326650000.' });
        if (R.limited) return json(429, { error: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 326650000.' });
        if (what === 'qr/data/codes' && m === 'GET') return json(200, { data: { docs: R.docs }, sha: 's' + R.sha });
        if (what === 'qr/data/codes' && m === 'PUT') { const b = JSON.parse(r.request().postData());
          if (b.sha !== 's' + R.sha) return json(409, { error: 'CONFLICT' }); R.docs = b.content.docs; R.sha++; return json(200, { sha: 's' + R.sha }); }
        if (what === 'qr-routes/data/routes') return json(200, { data: R.routes });
        if (what === 'qr-routes/commit' && R.failCommit) return json(502, { error: 'GITHUB', message: 'Bad credentials' });
        if (what === 'qr-routes/commit') { R.routes = JSON.parse(JSON.parse(r.request().postData()).files[0].content); return json(200, {}); }
        return json(404, { error: 'NOT_FOUND' });
      }
      if (u.startsWith('https://resources.mismo.org/qr/data/')) return r.fulfill({ status: 404, body: '' });
      if (u.startsWith('https://resources.mismo.org/qr/')) return r.fulfill({ body: fs.readFileSync(path.join(ROOT, 'index.html')), contentType: 'text/html' });
      return r.abort();
    });
    await p.goto('https://resources.mismo.org/qr/');
    await p.waitForSelector('#view .hqrow, #view .hqcard', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(500);
    /* run the page's clock forward in 15-second steps, letting each step's reads finish */
    const ahead = async ms => { for (let t = 0; t < ms; t += 15000) { await p.clock.runFor(Math.min(15000, ms - t)); await p.waitForTimeout(60); } };
    const count = re => R.calls.filter(c => re.test(c)).length;
    const hide = async on => { await p.evaluate(on => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => on ? 'hidden' : 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }, on); await p.waitForTimeout(150); };
    return { p, ctx, errs, R, ahead, count, hide };
  }
  const CODES = /^GET qr\/data\/codes$/, ROUTES = /^GET qr-routes\/data\/routes$/;

  await check('The page safety list is in force on resources.mismo.org: other places are refused (CN-238)', async () => {
    const t = await liveEditor('jcritchley@mismo.org');
    noErrors(t.errs);
    const r = await t.p.evaluate(async () => {
      const seen = []; document.addEventListener('securitypolicyviolation', e => seen.push(e.violatedDirective + ' ' + e.blockedURI));
      let sent = true; try { await fetch('https://elsewhere.test/leak', { method: 'POST', body: 'x' }); } catch (e) { sent = false; }
      const s = document.createElement('script'); s.src = 'https://elsewhere.test/x.js'; document.head.appendChild(s);
      await new Promise(z => setTimeout(z, 300));
      return { sent, seen };
    });
    expect(!r.sent, 'a send to another place was not refused');
    expect(r.seen.some(x => /^connect-src/.test(x)) && r.seen.some(x => /^script-src/.test(x)), 'expected connect-src and script-src refusals, saw: ' + r.seen.join(', '));
    await t.ctx.close();
  });

  await check('Reads (CN-117): the codes every 2 minutes (3 when idle), the scan list every 15, nothing in a hidden tab', async () => {
    const t = await liveEditor();
    expect(t.count(CODES) === 1, 'the codes should be read once on opening, got ' + t.count(CODES));
    t.R.calls.length = 0;
    await t.ahead(105000);
    expect(t.count(CODES) === 0, 'no re-read of the codes before 2 minutes, got ' + t.count(CODES));
    await t.ahead(30000);
    expect(t.count(CODES) === 1, 'one re-read of the codes at 2 minutes, got ' + t.count(CODES));
    await t.ahead(12 * 60000);
    const busy = t.count(CODES);
    expect(busy >= 4 && busy <= 6, 'every 2 minutes, then every 3 once idle, over 14 minutes: expected 4 to 6 reads, got ' + busy);
    expect(t.count(ROUTES) === 0, 'the scan list should not be checked again before 15 minutes, got ' + t.count(ROUTES));
    await t.ahead(60000);
    expect(t.count(ROUTES) === 1, 'the scan list should be checked once by 15 minutes, got ' + t.count(ROUTES));
    await t.hide(true); t.R.calls.length = 0;
    await t.ahead(20 * 60000);
    expect(t.R.calls.length === 0, 'a hidden tab should read nothing, got ' + t.R.calls.join(', '));
    await t.hide(false); await t.p.waitForTimeout(300);
    expect(t.count(CODES) === 1, 'one catch-up read when the tab shows again, got ' + t.count(CODES));
    noErrors(t.errs); await t.ctx.close();
  });

  await check('A forced 429 (CN-117): the change is kept, reads pause, and it saves after', async () => {
    const t = await liveEditor(), p = t.p;
    await p.click('nav button[data-hq="codes"]'); await p.waitForTimeout(300);
    await p.click('#view .hqrow[data-open="LIVE01"]'); await p.waitForTimeout(300);
    t.R.limited = true; t.R.calls.length = 0;
    await p.click('#c-off'); await p.fill('#c-reason', 'Event is over'); await p.click('#c-offgo'); await p.waitForTimeout(400);
    expect(t.R.calls.length === 1 && /^PUT/.test(t.R.calls[0]), 'one save attempt, then nothing: ' + t.R.calls.join(', '));
    const shown = await p.evaluate(() => ({ toast: document.querySelector('.toast')?.textContent || document.body.innerText.match(/Kept on this page[^\n]*/)?.[0] || '',
      line: (document.getElementById('rl-line') || {}).hidden === false ? document.getElementById('rl-line').textContent : '',
      on: !!document.getElementById('c-on') }));
    expect(shown.on, 'the change should stay on the page (the code shown as turned off)');
    expect(/will save shortly/.test(shown.line), 'the quiet line should say it will save shortly, got "' + shown.line + '"');
    expect(t.R.docs.LIVE01.off === false, 'nothing should be saved yet');
    await t.ahead(4 * 60000);
    expect(t.R.calls.length === 1, 'no relay calls during the 5-minute pause, got ' + t.R.calls.join(', '));
    t.R.limited = false;
    await t.ahead(90000); await p.waitForTimeout(300);
    expect(t.R.docs.LIVE01.off === true && t.R.docs.LIVE01.offReason === 'Event is over', 'the kept change should be saved after the pause');
    expect((t.R.docs.LIVE01.history || []).filter(h => /Turned the code off/.test(h.what)).length === 1, 'the history line should be saved exactly once');
    expect(t.R.routes.codes.LIVE01.x === 1, 'the scan list phones read should follow the saved change');
    expect(await p.evaluate(() => (document.getElementById('rl-line') || { hidden: true }).hidden), 'the quiet line should go once it is saved');
    expect(await p.evaluate(() => !!document.getElementById('c-on')), 'the page should still show the change');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('GitHub\'s "rate limit exceeded" on a read (CN-117) also pauses reads for 5 minutes', async () => {
    const t = await liveEditor();
    t.R.limited = 'github'; t.R.calls.length = 0;
    await t.ahead(135000);
    expect(t.count(CODES) === 1, 'the 2-minute read should meet the limit once, got ' + t.count(CODES));
    await t.ahead(4 * 60000);
    expect(t.count(CODES) === 1, 'no reads during the pause, got ' + t.count(CODES));
    t.R.limited = false;
    await t.ahead(150000);
    expect(t.count(CODES) === 2, 'reads start again after the pause, got ' + t.count(CODES));
    noErrors(t.errs); await t.ctx.close();
  });

  /* 7. CN-120: background problems go on System Health (only Jonna sees it), never a pop-up or banner */
  await check('System Health (CN-120): in the menu for Jonna, and it opens with no page errors', async () => {
    const t = await open(opts()), p = t.page;
    expect(await p.evaluate(() => !document.querySelector('nav button[data-hq="health"]').hidden), 'Jonna should see System Health in the menu');
    await menu(p, 'health');
    const txt = await p.evaluate(() => document.getElementById('view').innerText);
    expect(/System Health/.test(txt) && /No problems or warnings/.test(txt), 'System Health should open and say there are no problems, got: ' + txt.slice(0, 200));
    noErrors(t.errs); await t.close();
  });

  await check('System Health (CN-120): other staff never see it, and a scan list that did not update is no banner', async () => {
    const t = await liveEditor(), p = t.p;
    expect(await p.evaluate(() => document.querySelector('nav button[data-hq="health"]').hidden), 'System Health should be hidden for other staff');
    t.R.failCommit = true;
    await p.click('nav button[data-hq="codes"]'); await p.waitForTimeout(300);
    await p.click('#view .hqrow[data-open="LIVE01"]'); await p.waitForTimeout(300);
    await p.click('#c-off'); await p.fill('#c-reason', 'Done'); await p.click('#c-offgo'); await p.waitForTimeout(500);
    const seen = await p.evaluate(() => ({ bar: !!document.querySelector('.publishbar'), toast: (document.getElementById('toast') || {}).textContent || '',
      badge: !(document.getElementById('health-n') || { hidden: true }).hidden }));
    expect(t.R.docs.LIVE01.off === true, 'the change itself should be saved');
    expect(!seen.bar, 'no "scan list didn\'t update" bar on the page');
    expect(!/scan list|GitHub|relay|flow/i.test(seen.toast), 'the toast should be calm and name nothing in the background, got "' + seen.toast + '"');
    expect(!seen.badge, 'no System Health count for other staff');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('System Health (CN-120): Jonna sees the scan list problem there, with Try Again, and the count clears', async () => {
    const t = await liveEditor('jcritchley@mismo.org'), p = t.p;
    t.R.failCommit = true;
    await p.click('nav button[data-hq="codes"]'); await p.waitForTimeout(300);
    await p.click('#view .hqrow[data-open="LIVE01"]'); await p.waitForTimeout(300);
    await p.click('#c-off'); await p.fill('#c-reason', 'Done'); await p.click('#c-offgo'); await p.waitForTimeout(500);
    expect(!await p.evaluate(() => !!document.querySelector('.publishbar')), 'no banner on the working pages');
    expect(await p.evaluate(() => !document.getElementById('health-n').hidden), 'the System Health count should show for Jonna');
    await p.evaluate(() => document.getElementById('panel-x').click()); await p.waitForTimeout(300);
    await menu(p, 'health');
    const row = await p.evaluate(() => { const r = document.querySelector('[data-health="routes"]'); return r ? r.innerText : ''; });
    expect(/Problem/.test(row) && /routes\.json/.test(row) && /Since/.test(row) && /Try Again/.test(row), 'a Problem line for the scan list with since-when and Try Again, got: ' + row);
    t.R.failCommit = false;
    await p.click('[data-health="routes"] [data-publish="routes"]'); await p.waitForTimeout(600);
    expect(!await p.evaluate(() => !!document.querySelector('[data-health="routes"]')), 'the line should go once the scan list is up to date');
    expect(t.R.routes.codes.LIVE01.x === 1, 'the scan list should follow the saved change');
    expect(await p.evaluate(() => document.getElementById('health-n').hidden), 'the count should clear');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('System Health (CN-120): paused reads are not a line on the page; Jonna sees a Warning that clears', async () => {
    const t = await liveEditor('jcritchley@mismo.org'), p = t.p;
    t.R.limited = true;
    await t.ahead(135000);
    expect(await p.evaluate(() => (document.getElementById('rl-line') || { hidden: true }).hidden), 'no line at the bottom when only reads are paused');
    await menu(p, 'health');
    const row = await p.evaluate(() => { const r = document.querySelector('[data-health="limit"]'); return r ? r.innerText : ''; });
    expect(/Warning/.test(row) && /hourly limit/.test(row), 'a Warning line for the hourly limit, got: ' + row);
    t.R.limited = false;
    await t.ahead(6 * 60000); await p.waitForTimeout(300);
    expect(!await p.evaluate(() => !!document.querySelector('[data-health="limit"]')), 'the Warning should clear once reads start again');
    noErrors(t.errs); await t.ctx.close();
  });

  await check('System Health (CN-120): a scan log gone quiet for 30 days is a Problem only Jonna sees', async () => {
    const t = await liveEditor('jcritchley@mismo.org', Date.now() - 60 * 864e5), p = t.p;
    expect(await p.evaluate(() => !document.getElementById('health-n').hidden), 'the System Health count should show');
    await menu(p, 'health');
    const row = await p.evaluate(() => { const r = document.querySelector('[data-health="scanlog"]'); return r ? r.innerText : ''; });
    expect(/Problem/.test(row) && /No scans recorded/.test(row) && /QR Scan Log/.test(row), 'a Problem line for the quiet scan log, got: ' + row);
    noErrors(t.errs); await t.ctx.close();
    const u = await liveEditor(undefined, Date.now() - 60 * 864e5);
    expect(await u.p.evaluate(() => (document.getElementById('health-n') || { hidden: true }).hidden && !/Scan Log/.test(document.body.innerText)), 'other staff see nothing of it');
    noErrors(u.errs); await u.ctx.close();
  });

  /* CN-281: a saved file over 70% of the save relay's 1 MB limit is a Problem on System Health */
  await check('Storage watch (CN-281): a saved file over 70% of 1 MB is a System Health Problem naming it', async () => {
    const t = await liveEditor('jcritchley@mismo.org', Date.now() - 2 * 864e5, 'x'.repeat(720000)), p = t.p;
    await menu(p, 'health');
    const row = await p.evaluate(() => { const r = document.querySelector('[data-health="storage"]'); return r ? r.innerText : ''; });
    expect(/Problem/.test(row) && /qr-data data\/codes\.json is about 70\d KB/.test(row) && /1 MB/.test(row), 'a Problem line naming codes.json and its size, got: ' + row);
    expect(!await p.evaluate(() => !!document.querySelector('.toast.on, .banner')), 'never a pop-up');
    noErrors(t.errs); await t.ctx.close();
    const u = await liveEditor('jcritchley@mismo.org');
    await menu(u.p, 'health');
    expect(!await u.p.evaluate(() => !!document.querySelector('[data-health="storage"]')), 'small files: no storage line');
    expect(await u.p.evaluate(() => /Storage/.test(document.getElementById('view').innerText)), 'What It Watches lists Storage');
    noErrors(u.errs); await u.ctx.close();
  });

  /* CN-501: an error on the live page is sent to the relay's /qr/errors once, with no personal data; preview mode sends nothing */
  await check('Page errors (CN-501): a live-page error is posted once to the relay /qr/errors, none in preview', async () => {
    for (const live of [true, false]) {
      const p = await browser.newPage(); const posts = [];
      p.on('pageerror', () => {});
      await p.route('**/*', async r => {
        const u = r.request().url();
        if (u.includes('/qr/errors')) { posts.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({ status: 404, body: '{}', contentType: 'application/json' }); }
        if (u.includes('/assets/back.js')) return r.fulfill({ contentType: 'application/javascript', body: '' });
        if (u.startsWith('https://resources.mismo.org/qr/data/')) return r.fulfill({ status: 404, body: '' });
        if (/^https?:\/\/(resources\.mismo\.org|qr\.test)\/qr\//.test(u)) return r.fulfill({ body: fs.readFileSync(path.join(ROOT, 'index.html')), contentType: 'text/html' });
        return r.abort();
      });
      await p.goto((live ? 'https://resources.mismo.org' : 'http://qr.test') + '/qr/?c=ZZZ', { waitUntil: 'commit' });
      await p.waitForTimeout(800);
      await p.evaluate(() => { const f = () => { throw new Error('boom'); }; setTimeout(f); setTimeout(f); });
      await p.waitForTimeout(800);
      if (live) expect(posts.length === 1 && posts[0].msg.includes('boom') && Object.keys(posts[0]).sort().join() === 'col,line,msg,page,src,ver', 'one post expected, got ' + JSON.stringify(posts));
      else expect(!posts.length, 'preview mode must send nothing');
      await p.close();
    }
  });

  /* CN-180: the daily health report for the Failure Watcher (tools/health-check.mjs), on made-up folders */
  await check('Health report (CN-180): only what isn\'t fine, the same keys, since kept, nothing else sent', async () => {
    const os = require('os');
    const hc = await import(require('url').pathToFileURL(path.join(ROOT, 'tools', 'health-check.mjs')).href);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-health-')), qr = path.join(tmp, 'qr'), data = path.join(tmp, 'data');
    fs.mkdirSync(path.join(qr, 'data'), { recursive: true }); fs.mkdirSync(path.join(data, 'data'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(qr, 'index.html'));
    const now = Date.parse('2026-12-05T15:00:00Z'), old = now - 60 * 864e5;
    const docs = { AAA111: { id: 'AAA111', dest: 'https://www.mismo.org/', start: '2026-09-01', created: old },
                   BBB222: { id: 'BBB222', dest: 'https://www.mismo.org/x', end: '2026-10-01', created: old } };
    const w = (f, j) => fs.writeFileSync(f, typeof j === 'string' ? j : JSON.stringify(j));
    w(path.join(data, 'data', 'codes.json'), { docs });
    w(path.join(qr, 'data', 'routes.json'), hc.routesFrom(docs));
    w(path.join(data, 'data', 'scans-2026-12.json'), { list: [{ code: 'AAA111', at: '2026-12-02T15:54:02Z' }] });
    let r = hc.report({ qr, data, now });
    expect(r.system === 'QR Codes' && r.checkedAt === new Date(now).toISOString() && Array.isArray(r.problems) && !r.problems.length,
      'all fine should be an empty list, got ' + JSON.stringify(r));
    expect(JSON.stringify(JSON.parse(fs.readFileSync(path.join(data, 'data', 'health-report.json'), 'utf8'))) === JSON.stringify(r), 'the report file is written');
    /* the scan list behind, a month that can't be read, and the scan log quiet */
    w(path.join(qr, 'data', 'routes.json'), { codes: { AAA111: { d: 'https://old.example/' } } });
    w(path.join(data, 'data', 'scans-2026-12.json'), '{ not json');
    r = hc.report({ qr, data, now });
    const keys = r.problems.map(p => p.key).sort().join(',');
    expect(keys === 'routes,scans', 'expected routes and scans, got ' + keys);
    expect(r.problems.every(p => /^(red|amber)$/.test(p.level) && p.note && p.name && p.since === new Date(now).toISOString()), 'each problem has a level, name, note and since');
    w(path.join(data, 'data', 'scans-2026-12.json'), { list: [] });
    w(path.join(data, 'data', 'scans-2026-10.json'), { list: [{ code: 'AAA111', at: '2026-10-01T15:00:00Z' }] });
    r = hc.report({ qr, data, now: now + 864e5 });
    const q = r.problems.find(p => p.key === 'scanlog'), ro = r.problems.find(p => p.key === 'routes');
    expect(q && q.level === 'red' && /No QR scan recorded since Oct 1, 2026/.test(q.note) && /1 code has/.test(q.note), 'a quiet scan log is red, got ' + JSON.stringify(q));
    expect(ro && ro.since === new Date(now).toISOString(), 'the same problem keeps its first since');
    expect(!r.problems.some(p => p.key === 'scans'), 'a month that reads again clears');
    /* CN-501: page errors the page reported (health/errors.json), last 24 hours only, amber */
    fs.mkdirSync(path.join(data, 'health'), { recursive: true });
    const iso = t => new Date(t).toISOString();
    w(path.join(data, 'health', 'errors.json'), { errors: [{ sig: 'a', page: 'codes', msg: 'x is not defined', src: 'https://resources.mismo.org/qr/', line: 5, col: 1, ver: 'QR-2', first: iso(now - 7200e3), last: iso(now - 3600e3), count: 2 },
      { sig: 'b', page: 'old', msg: 'ancient', last: iso(now - 3 * 864e5), count: 1 }] });
    r = hc.report({ qr, data, now });
    const pe = r.problems.find(p => p.key === 'pageErrors');
    expect(pe && pe.level === 'amber' && /^1 error /.test(pe.note) && /x is not defined/.test(pe.details) && !/ancient/.test(pe.details), 'a recent page error is amber, an old one is not listed, got ' + JSON.stringify(pe));
    fs.rmSync(path.join(data, 'health'), { recursive: true, force: true });
    expect(!hc.report({ qr, data, now }).problems.some(p => p.key === 'pageErrors'), 'no errors file, no problem');
    /* CN-281: a file over 70% of 1 MB is a red 'storage' problem naming it and its size, and fails the run */
    w(path.join(data, 'data', 'scans-2026-10.json'), { list: [{ code: 'AAA111', at: '2026-10-01T15:00:00Z', pad: 'x'.repeat(hc.STORAGE_LIMIT) }] });
    r = hc.report({ qr, data, now: now + 864e5 });
    const st = r.problems.find(p => p.key === 'storage');
    expect(hc.STORAGE_LIMIT === 716800 && st && st.level === 'red' && /GitMISMO\/QR-data data\/scans-2026-10\.json is 70\d KB \([\d,]+ bytes\)/.test(st.note), 'a red storage problem naming the file and size, got ' + JSON.stringify(st));
    const run = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'tools', 'health-check.mjs'), qr, data, new Date(now + 864e5).toISOString()], { encoding: 'utf8' });
    expect(run.status === 1 && /Storage: .*scans-2026-10\.json/.test(run.stderr), 'the run should fail with a plain message naming the file, got ' + run.status + ' ' + run.stderr);
    expect(JSON.parse(fs.readFileSync(path.join(data, 'data', 'health-report.json'), 'utf8')).problems.some(p => p.key === 'storage'), 'the report is still written when it fails');
    w(path.join(data, 'data', 'scans-2026-10.json'), { list: [] });
    expect(!hc.report({ qr, data, now: now + 864e5 }).problems.some(p => p.key === 'storage'), 'a file back under the limit clears');
    const src = fs.readFileSync(path.join(ROOT, 'tools', 'health-check.mjs'), 'utf8');
    expect(!/fetch\(|sendMail|issues|nodemailer|smtp/i.test(src.replace(/^\s*\/\/.*$/gm, '')), 'the check must not send email, open issues or call anything');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /* Accessibility (CN-484, qr-a11y): axe-core scans each page for labels, contrast and keyboard use, and fails on any problem */
  const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  const axeScan = async (p, what) => {
    await p.evaluate(AXE);
    const r = await p.evaluate(() => axe.run(document, { preload: false, runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
    expect(!r.violations.length, 'Accessibility problems on ' + what + ':\n' + r.violations.map(v => v.id + ' (' + v.impact + '): ' + v.help + ' [' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ') + ']').join('\n'));
  };
  await check('Accessibility (CN-484): every menu page has no labels, contrast or keyboard problems', async () => {
    const t = await open(opts()), p = t.page;
    await axeScan(p, 'Overview');
    const names = await p.evaluate(() => [...document.querySelectorAll('nav button[data-hq]')].filter(b => !b.hidden).map(b => b.dataset.hq));
    for (const n of names.filter(n => n !== 'overview')) { await menu(p, n); await axeScan(p, n); }
    noErrors(t.errs); await t.close();
  });

  await browser.close();
  const bad = results.filter(r => !r.ok);
  console.log('\n' + (results.length - bad.length) + ' of ' + results.length + ' checks passed.');
  process.exit(bad.length ? 1 : 0);
})();
