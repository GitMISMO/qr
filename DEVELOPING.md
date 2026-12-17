# Developing the QR Code Manager

- The whole tool is `index.html`. It is live at resources.mismo.org/qr/ from `main` (GitHub Pages), so **pushing to
  main is going live**. Run the checks first. Once Pages' source is switched to GitHub Actions, it goes live only after
  every check passes (CN-238, below).
- Off resources.mismo.org (a local copy, the checks) it opens in **preview mode** with made-up
  codes kept in the browser, and never signs in or saves anything real.

## Checks

    npm install
    npx playwright install chromium
    npm test

`tests/run.js` opens the page in a headless browser (`tests/harness.js`) and checks that the
scripts parse, the page opens with no errors, a scan link (`?c=`) still works (a live code shows only navy on a
phone-sized screen, below), and the browser's
Back button (below), the read timings and a forced 429 (CN-117, below, through a stand-in sign-in and relay), and
System Health (CN-120, below), the daily health report (CN-180, below) and the storage watch (CN-281, below). The same checks run in GitHub Actions on every push (`.github/workflows/checks.yml`), and they decide what goes live (CN-238, below).

## The accessibility scan (CN-484)

- `npm test` also runs axe-core (a dev dependency) on Overview and every left-menu page the signed-in user sees
  (WCAG 2 A and AA: labels, contrast, keyboard use) and fails on any problem it finds, naming the rule and the element.
- Keep new text colors at 4.5:1 or better on their background (`--ink-3`, `--warn` and `--good` were darkened for this).
- `DATA-INVENTORY.md` lists the personal data this system holds (CN-484); update it if the data held changes.

## Publish only after the checks pass (CN-238)

- **QR Checks and Publish** (`.github/workflows/checks.yml`) runs `npm test` on every push. With Pages' source set to
  **GitHub Actions** (Settings → Pages → Source), it is the only way the page goes live: only on `main`, and only if
  every check passed, it packages the repository as it is and publishes it to resources.mismo.org/qr/. A failing check
  publishes nothing: the live page stays as it was, and the failed run reaches the Failure Watcher like any other.
- **Still to switch (Dec 6, 2026):** the source is still "Deploy from a branch" (`main`), and the Change Notices key
  can't change Pages settings, so GitHub still publishes `main` by itself. The `pages-source` job reads the setting on
  each run and says so with a warning; `package` and `publish` run by themselves as soon as it is switched, with no
  change to the workflow. Switching doesn't take the page down: the current copy stays up until the next run publishes.
- That includes the scan list: the save relay's "Update the QR scan list" commits go through the same checks, so phones
  follow a save in **a few minutes** (checks about a minute, then packaging and publishing). The page says "within a
  few minutes", and the routes check gives a fresh save 10 minutes before calling the website's copy behind.
- Runs on `main` go one at a time, in order, so an older save is never published over a newer one.
- To publish again by hand (for example after a flaky check): Actions → QR Checks and Publish → Run workflow on `main`,
  or `gh workflow run checks.yml -R GitMISMO/qr`. To roll back: revert the commit on `main`; the revert is checked and
  published the same way.

## The page safety list (CN-238)

- The first thing in `<head>` is a Content-Security-Policy `<meta>`: code only from resources.mismo.org itself (plus
  the page's own inline scripts), the font from Google Fonts, and data sent only to MISMO's save relay (`relayUrl`) and
  the QR Scan Log flow (`scanLogUrl`). No frames, no plugins, no `<base>`, forms post only to this site. Navigating to a
  code's destination is not limited by it.
- `npm test` fails if the list is missing, is not first, or names anything else; every page the checks open also
  fails on anything the list blocks, and one check proves a send or script from elsewhere is refused on the live path.
- A new place the page needs (another relay, a new flow, a script from elsewhere) must be added to the list, to the
  check in `tests/run.js` and to System Health's What It Watches line, in the same change.

## The browser's Back button (CN-033)

- `<head>` loads the shared `/assets/back.js` right after the `/assets/session.js` line. It is
  owned by Forms and shared pages: never copy it here, and never call `history.pushState` for this.
  The harness serves the live copy (set `MISMO_BACK=<file>` to try a local one).
- Each left-menu page (`nav button[data-hq]`, marked with `aria-current` by `go()`) is a history
  step. No menu button is marked in the HTML itself, so the helper waits until the app has opened.
- Layers Back closes, registered bottom first next to the rail code: the menu drawer on a narrow
  screen (closes like a click on its scrim), then the code panel (`closePanel()`, the same as its X).
  A new panel, pop-up or drawer must be registered there too, with `MismoBack.layer({ isOpen, close })`.

## The masthead (CN-053)

- It is Certification Management's masthead, to the pixel: a 68px navy bar (`--hq-h`), padding `0 22px`, 14px gaps,
  logo box `9px 13px` with 5px corners, logo 24px tall, a 1px divider 42px tall, the name at 16px / 500 / `#94c8e9`.
  At 560px and under it shrinks exactly as Certification Management's does (a 55px bar). The left menu and the
  scan page take their top from `--hq-h`, so change the height there only.
- No December hat in this page: the shared `/assets/holiday.js` (loaded by session.js) draws it.

## A scan is navy until the next page (CN-101)

- A scan (`?c=`) paints the page navy `#06202f` (the color MyMISMO and phones use when an app opens) from the first
  moment: the `<head>` script that sets `window.__QR_SCAN` also sets `<html data-scan>`, an inline navy background and
  a navy `theme-color`, and the CSS hides everything but `#scan-screen`. No masthead, no white card.
- A live code goes straight on with `location.replace` and nothing drawn (the scan is still logged first). Only if the
  lookup takes more than about a second does a small light spinner appear on the navy (`.scanwait`, no card).
- The error, not-active-yet and no-longer-active cards are unchanged: `runScan` removes `data-scan` to show them, so
  they appear with the masthead exactly as before. Never bring back a card or a header for a live code.
- `npm test` checks this on a phone-sized screen through the live path (resources.mismo.org, served by the test),
  sampling every frame: plain navy only, the spinner on a slow lookup, and the cards still shown.

## GitHub's hourly limit (CN-117, the app side of CN-014)

Every MISMO app shares the save relay's one GitHub account and its 5,000 calls an hour. So:

- **Reads** (`Poll` in `index.html`): the codes file every 2 minutes, every 3 once nobody has touched the page for
  10 minutes (`Poll.CODES`, `Poll.CODES_IDLE`); the scan-list check every 15 (`Poll.ROUTES`). Scan counts are read only
  when the page opens. Nothing while the tab is hidden (`document.hidden`); when it shows again, one catch-up read if one
  came due. Don't add a re-read on a timer or on focus anywhere else.
- **A rate-limit answer** (HTTP 429, error `RATE_LIMITED`, or a message containing "rate limit exceeded") is caught in
  `relayCall` (`Limit`): every relay call from the page stops for 5 minutes, or until the reset time the answer gives.
- **A save that meets it** is kept (`Site.hold`): shown on the page at once, with a quiet line at the bottom ("kept here
  and will save shortly"), and sent by `Site.flush()` when the pause ends, onto the newest records, followed by the scan
  list. It is never taken back. Closing the tab while one waits asks first.
- This system has no GitHub jobs that use a personal key (CN-281 checked Dec 6, 2026): `checks.yml` here and
  `health-check.yml` in QR-data each use only their own repository's built-in `GITHUB_TOKEN`, with the least
  permissions they need; the scan log is a Power Automate flow. Keep it that way.
- `npm test` checks all of this with the page's clock run forward.

## Background problems go on System Health, never a pop-up (CN-120)

- Anything the page notices that the person didn't just do (GitHub's hourly limit, an error on the save relay's side,
  the scan list phones read not updating, scan counts that couldn't be read, the old-codes move failing, the scan log
  going quiet) is `Health.set(key, 'problem'|'warning', what, fix)` and `Health.clear(key)` when it's fine again. It is
  never a toast, banner, bar or the bottom line. The **System Health** menu page (`vHealth`) lists each with what's
  wrong, since when and what fixes it, plus what the page watches.
- System Health and its count in the left menu show only for Jonna (`isJonna()`, `jcritchley@mismo.org`). In Preview
  Mode the stand-in user is Jonna, so it shows there.
- A problem only this tool can see: no scan recorded for 30 days while a code that is over 30 days old is live
  (`scanLogHealth`), meaning the QR Scan Log flow may have stopped without failing. A Problem line, never a pop-up.
- What stays on the working pages: messages about the person's own action (their change is kept and will save, they're
  offline, a file they picked), worded calmly and never naming GitHub, the relay, the scan list, flows or jobs
  (`relayMessage` is calm; `relayDetail` is the technical version for System Health).
- A scan list that didn't update is retried by itself every 2 minutes while an editor has the page open (`Poll`),
  and Jonna has Try Again on its System Health line. Lines live in the open page only: they are what this browser saw.

## The daily health report for the Failure Watcher (CN-180)

- The Failure Watcher in GitMISMO/mismo-connections decides whether Jonna hears about a problem. This system never
  emails her or opens an issue for her; it hands its findings over in **`data/health-report.json` in GitMISMO/QR-data**
  (the README "Failure Watcher" format: `{ system, checkedAt, problems: [{ key, name, level, note, details, since }] }`).
- **QR Codes Health Check** (`.github/workflows/health-check.yml` in **GitMISMO/QR-data**, daily about 5:20 AM Denver,
  and Actions → Run workflow) checks out this repository (public, so no key) and runs `tools/health-check.mjs`, then
  commits the report with QR-data's own `GITHUB_TOKEN`. The workflow lives in QR-data only so it can write there
  without a MISMOGH key; its code is here.
- It lists only what isn't fine, with keys that stay the same: `routes` (data/routes.json here behind QR-data
  codes.json, skipped for 30 minutes after a save), `scans` (a scans-YYYY-MM.json that can't be read, amber),
  `scanlog` (no scan for 30 days while a code over 30 days old is live, as `scanLogHealth`), `scanlog-url`
  (CONFIG.scanLogUrl empty) and `codes` (codes.json can't be read). `since` is kept from the previous report.
- What one open page sees (GitHub's hourly limit, a save relay answer, the old-codes move) stays on the page's System
  Health only, which is unchanged. If the job doesn't run for 36 hours the watcher treats that as a problem itself.
- Run it here with `node tools/health-check.mjs <qr folder> <QR-data folder>`; `npm test` checks it on made-up files.

## Page errors go to the health report (CN-501)

- A `<head>` script in `index.html` (next to `__QR_LIVE`) listens for `error` and `unhandledrejection` on the live page
  only (never in Preview Mode or the checks) and POSTs `{ page, msg, src, line, col, ver }` to the save relay's
  `/qr/errors` (relay request 35, MBA Relay Request 17): no sign-in, no personal data, one per kind per page load, at
  most 5 a load. The relay keeps them in **GitMISMO/QR-data `health/errors.json`** (14 days) once `"pageErrors": true`
  is on the `qr` project in the relay's projects.json; until then it answers NOT_FOUND and the page ignores it.
- The daily QR Codes Health Check lists errors seen in the last 24 hours as an amber `pageErrors` problem in
  `data/health-report.json`, so the Failure Watcher sees them.

## Storage watch (CN-281)

- Every file this system saves is watched against 70% of the save relay's 1 MB limit (716,800 bytes): QR-data
  `data/codes.json`, the monthly `data/scans-YYYY-MM.json` and `data/health-report.json`, and `data/routes.json` here.
- The daily **QR Codes Health Check** measures them all; one over the limit is a red `storage` problem in the health
  report naming the file and its size, and the run fails with the same plain message (after the report is saved), so
  the Failure Watcher picks it up. Never a banner, and never an email from this system.
- The page measures the files it reads and saves (codes, scan counts, scan list); one over the limit is a Problem on
  System Health (Jonna only), and What It Watches has a Storage line.
- Scan counts already roll into one file a month (old months are kept; the page reads back to the oldest code's
  month). `codes.json` holds the codes themselves, not a log; if it ever nears the limit, split it, never delete.

## Date-proof checks (CN-281)

- No check may assume today's date, month or year, or which month is open: fixed sample dates go with a fixed clock
  (the health report check), and everything else is built from the test's own clock.
- `npm run test:dates` (`tests/dates.js`) runs every check again with the clock at the last day of this month, at
  Dec 31 and at the end of next February, 11:30 PM (`QR_TEST_NOW`, set in Node and in every test page by
  `tests/harness.js`). Run it after changing anything with dates. It is not in GitHub Actions, to save minutes.
