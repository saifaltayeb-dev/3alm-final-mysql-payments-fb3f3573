# Testing report

Run everything: `npm run test:all` (Node 22+; no database server needed, every test creates its own temp SQLite file).

| Suite | Command | Result on this build |
|---|---|---|
| API & security | `npm test` | **143 passed, 0 failed** |
| Paymob booking payments | `npm run test:payments` | **62 passed, 0 failed** |
| Finance: subscriptions, commission, refunds, settlements | `npm run test:finance` | **75 passed, 0 failed** |
| Manual payments | `npm run test:manual` | **90 passed, 0 failed** |
| Trust score | `npm run test:trust` | **34 passed, 0 failed** |
| QR / verify | `npm run test:qr` | **10 passed, 0 failed** |
| Email flows | `npm run test:email` | **98 passed, 0 failed** |
| Google sign-in | `npm run test:google` | **31 passed, 0 failed** |
| Email verification code | `npm run test:verify` | **27 passed, 0 failed** |
| MySQL schema + dialect | `npm run test:mysql` | **19 passed, 0 failed** (289 statements parsed as MySQL) |
| Frontend build | `npm --prefix frontend run build` | **built, 106 modules, no errors** |

`tests/email.test.js` has one timing-sensitive assertion ("startup reports the SMS provider") that reads the log immediately after the "server is up" line; it failed once during this work and passed 3/3 on rerun. It is a pre-existing race in the test, not in the app.

## Scenarios required by the brief, and where they are covered

`tests/finance.test.js` (all executed against a real server process + a fake Paymob):

1. successful booking payment — `1a–1g` (booking confirmed only after the signed webhook; 10% commission; ledger rows)
2. failed payment — `2a–2b`
3. pending payment — `3`
4. duplicate webhook — `4a–4b` (and `5e` for subscriptions)
5. premium subscription purchase — `5a–5f` (500 EGP intention, activation, fee in the ledger, 90 days)
6. premium expiration — `7a–7c` (falls back to Free, new booking 10%, old booking keeps 0%)
7. free plan commission — `1e`, `7b`, `14e`
8. booking cancellation — `8a`, `12a`
9. refund approval — `8b–8f`
10. refund rejection — `9a–9c` (reason required, no reversal)
11. successful gateway refund — `8g–8i` (refund call carries the original transaction id and the exact amount)
12. failed gateway refund — `11a–11d` (gateway refusal → `failed`, no reversal, cannot be double-processed)
13. partial refund — `10a–10e` (40 EGP of 100; commission reversal follows the partial amount)
14. unauthorized financial access — `13a–13f`
15. plan switching — `14a–14e` (manual activation, downgrade, history untouched)

Extra: manual-payment accrual and manual refund with a reference (`12a–12d`), settlements (`15a–15d`), platform report and filters (`16a–16d`), integer-only money columns (`17`), migrations recorded (`18`), no server-side 500s during the run (`19`).

## Email verification by code (added on request)

`tests/verify-code.test.js` covers: a 6-digit code is generated and emailed on signup (the code itself is never stored,
only its SHA-256 hash), the correct code verifies and signs the user in, a wrong code is refused with a generic message
and counts an attempt, an expired code (10 minutes) is refused, the sixth attempt is blocked with 429, a second resend
inside 60 seconds is throttled while the first is allowed and invalidates the previous code, an unknown address and a
wrong code produce the same answer, and the old link still verifies an account.

## Visual checks

Screenshots of every new page were taken from a running server (Chrome via Playwright) in Arabic and English, desktop and 390 px mobile, and inspected: `/payments`, `/refunds`, `/refunds/request/:id`, `/owner/finance`, `/owner/subscription`, `/owner/subscription/manage`, `/owner/subscription/checkout/premium`, `/admin/finance`, plus the owner dashboard panel. RTL layout, KPI cards, tables that collapse to cards on mobile, and English strings all render; no console errors.

## What could NOT be executed here, and why

* **A real Paymob charge, real webhook, real refund** — needs the merchant account and test keys (`PAYMOB_SECRET_KEY`, …). The tests use a local fake that implements the documented request/response shapes.
* **Live mode** — blocked on Paymob approval (see `docs/PAYMENTS.md` §4).
* **A live MySQL server** — this environment has the MySQL client only (`mysql 8.0.46`), no server and no root to
  install one. The MySQL schema and all 289 server queries are parsed with a MySQL dialect parser, the schema is
  compared column-by-column against what the app creates on SQLite, and the driver path was executed up to a real TCP
  connect (`ECONNREFUSED` surfaced synchronously). No query ran against a real MySQL engine — run
  `npm run db:migrate:mysql` against Railway once and watch the startup log (`[قاعدة البيانات] MySQL — …`).
* **Automatic payouts / split payments** — not offered by the current Paymob account; the internal settlement ledger is used instead.
* **Email delivery** — no SMTP credentials here; the mail module prints messages to the log instead of sending (existing behaviour).
