# QR Code Manager

MISMO's QR codes: who made each one, for whom, where it is placed, how often it is scanned, and when it ends.
Staff manage them at resources.mismo.org/qr/ (signed in); a scan link (`?c=CODE`) opens for anyone and sends the
person on, using the public scan list `data/routes.json` in this repository.

- The codes and the monthly scan counts are saved in the private GitMISMO/QR-data through MISMO's save relay; the
  QR Scan Log flow (Power Automate) records each scan.
- The daily QR Codes Health Check (in QR-data) reports to the Failure Watcher; System Health in the page shows Jonna
  what the page notices.
- How to change it, check it and put it live: [DEVELOPING.md](DEVELOPING.md). What changed: [CHANGELOG.md](CHANGELOG.md).
