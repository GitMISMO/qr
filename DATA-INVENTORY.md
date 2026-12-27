# QR Code Manager: Data Inventory (qr-inventory, CN-484)

Written Dec 12, 2026 under GitMISMO/mismo-connections `DATA-RETENTION.md` (5 years without activity; 2 years for
email-only contacts). Nothing was changed or cleared by writing this.

## Personal data held

| What | Where | Whose |
|---|---|---|
| Name (`by`, `savedBy`, history `by`) and work email (`byEmail`) of whoever created or changed a code | `data/codes.json` in GitMISMO/QR-data (each code, its history, and the file's `savedBy`) | MISMO staff who use the manager (2 people today) |
| Scan rows: code, time, device type (e.g. iPhone), region (e.g. US Eastern), outcome | `data/scans-YYYY-MM.json` in GitMISMO/QR-data | Anonymous scanners: no name, email, IP address or other identifier is stored, so these are not personal data under the rule |
| Daily health report (no personal data) | `data/health-report.json` in GitMISMO/QR-data | None |
| Page errors from people's screens: page, message, script address, line, column, version (no sign-in or personal details sent; since Dec 17, 2026, CN-501) | `health/errors.json` in GitMISMO/QR-data, kept 14 days by the save relay | None |
| Scan list (code to destination, no personal data) | `data/routes.json` in GitMISMO/qr | None |

The Code Manager itself (GitMISMO/qr) holds no personal data. Its preview mode keeps made-up codes in the browser only.

## What counts as activity here

A staff member creating, editing, turning off or copying a code (each is recorded in the code's history with a date),
or saving in the manager. Scans by the public are not activity of a person we hold details for.

## How long it keeps it today

Forever: nothing is cleared automatically. Codes and their history stay until staff remove them.

## How many people the rule would clear now

**0.** Both staff names on file (2 people) have activity from Sep 30, 2026 or later, far inside 5 years. There are no
email-only contacts. Scan rows hold no person, so there is nothing to clear there.
