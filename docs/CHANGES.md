# Files changed and added in this delivery

## Email verification by code (this follow-up)

| File | Change |
|---|---|
| `server/server.js` | `auth_tokens.code_hash / attempts / code_expires_at`; `issueVerifyCode()` (6 digits, hashed, 10-minute expiry); `POST /api/auth/verify-email` accepts `{email, code}` and still accepts `{token}`; resend limited to one per 60 s and five per address per day (checked after the password) |
| `server/mail.js` | new `templates.verifyCode({name, code, link, minutes})` — code first, link kept as a fallback |
| `frontend/src/components/VerifyCodeForm.jsx` | the code screen (6-digit input, resend with a 60 s countdown) |
| `frontend/src/pages/Register.jsx` | after signup the same `#verifySent` panel now shows the code form |
| `frontend/src/pages/VerifyEmail.jsx` | `/verify-email` (no token) shows the code screen; `/verify-email/:token` keeps the link flow |
| `frontend/src/context/StoreContext.jsx` | `verifyEmail()` accepts `{email, code}` or a link token |
| `frontend/src/styles/finance.css` | `.code-input` styling |
| `tests/verify-code.test.js` | 27 assertions for the code flow |
| `db/schema.mysql.sql` | the three new `auth_tokens` columns |

## MySQL migration (this follow-up)

| File | Purpose |
|---|---|
| `server/db.js` | the database layer: one synchronous API over SQLite (`node:sqlite`) or MySQL (`mysql2` via a worker + `Atomics` bridge), dialect translation, engine auto-detection, Railway variable parsing |
| `server/mysql-worker.js` | worker thread owning the mysql2 pool; pinned transaction connection; information_schema helpers |
| `server/mysql-migrate.js` | CLI runner: `npm run db:migrate:mysql` applies `db/schema.mysql.sql` + `db/migrations/*.sql` and prints the result |
| `db/schema.mysql.sql` | MySQL 8 schema: 22 tables, FKs, indexes, seeded plans, generated-column unique constraints, BIGINT money |
| `db/migrations/README.md` | how to add and apply later MySQL migrations |
| `tests/mysql-schema.test.js` | 19 assertions: schema parses as MySQL, schema matches the app's SQLite tables/columns, 289 server queries parse as MySQL, money is BIGINT, no `await` inside a transaction, Railway variable shapes |

Modified for the migration: `server/server.js` (createDb + `db.schema`, `rowid` → `id`, owner stadium names joined in JS),
`server/payments.js` and `server/manual.js` (`db.schema`), `server/finance.js` (`db.schema`, portable plan seeding,
`rowid` → `id`, MySQL branch that skips SQLite DDL), `package.json` (mysql2 dependency, `test:mysql`, `db:migrate:mysql`),
`.env.example`, `README.md`, `docs/MIGRATIONS.md`, `docs/TESTING.md`, `docs/MYSQL.md`.

## New server modules

| File | Purpose |
|---|---|
| `server/paymob.js` | shared Paymob client: config validation (test/live separation, live refusal), intention creation, checkout URL, HMAC verification, transaction normalisation, inquiry, refund and void |
| `server/finance.js` | migrations + schema, subscription plans and lifecycle, commission and ledger, refunds, settlements, owner/admin finance reports, subscription checkout and webhook handling, expiry reminders |

## New tests

| File | Purpose |
|---|---|
| `tests/finance.test.js` | 75 assertions covering the 15 required scenarios (fake Paymob server, real HTTP) |

## Modified server files

| File | Change |
|---|---|
| `server/server.js` | creates the shared Paymob client and the finance module; dispatches `/api/refunds`, `/api/subscriptions`, `/api/payments/history`; finance role routes for owner/admin; booking snapshot on creation; finance hook wiring; new private paths in `SEO_NOINDEX` |
| `server/payments.js` | configuration/intention/HMAC/inquiry moved to `server/paymob.js` (behaviour unchanged); the webhook now also forwards unmatched transactions to `finance.js` (subscription payments, refund confirmations); a `confirmed` hook accrues the ledger entry |
| `server/manual.js` | `confirmed` hook after an owner confirms a manual payment; `manualRefunded` hook so a legacy refund closes the matching refund request |
| `package.json` | `test:finance`, `db:migrate`, `test:all` includes finance |

## New frontend pages

| Route | File |
|---|---|
| `/payment/processing/:paymentId` | `frontend/src/pages/PaymentProcessing.jsx` |
| `/payments` | `frontend/src/pages/PaymentHistory.jsx` |
| `/refunds` | `frontend/src/pages/Refunds.jsx` |
| `/refunds/request/:bookingId` | `frontend/src/pages/RefundRequest.jsx` |
| `/owner/subscription` | `frontend/src/pages/SubscriptionPlans.jsx` |
| `/owner/subscription/checkout/:planId` | `frontend/src/pages/SubscriptionCheckout.jsx` |
| `/subscription/result/:paymentId` | `frontend/src/pages/SubscriptionResult.jsx` |
| `/owner/subscription/manage` | `frontend/src/pages/SubscriptionManage.jsx` |
| `/owner/finance` | `frontend/src/pages/OwnerFinance.jsx` |
| `/admin/finance` | `frontend/src/pages/AdminFinance.jsx` |

## New frontend support files

`frontend/src/components/FinanceParts.jsx` (status badges, KPI cards, tabs, plan card), `frontend/src/i18n/finance-dictionary.js` (English strings), `frontend/src/styles/finance.css`.

## Modified frontend files

| File | Change |
|---|---|
| `frontend/src/App.jsx` | routes for the ten pages |
| `frontend/src/layouts/MainLayout.jsx` | auth rules and page titles for the new routes; sidebar links (payment history, owner finance, subscription, admin finance) |
| `frontend/src/main.jsx` | imports `styles/finance.css` |
| `frontend/src/i18n/translate.js` | merges the finance dictionary |
| `frontend/src/pages/OwnerDashboard.jsx` | money/subscription panel with links |
| `frontend/src/pages/Admin.jsx` | link to the finance dashboard |

## Documentation

`docs/PAYMENTS.md` (Paymob setup, test mode, live mode, refunds, settlement), `docs/API.md`, `docs/TESTING.md` (test report), `docs/MIGRATIONS.md` (schema + rollback), `docs/CHANGES.md` (this file), plus a new section in `README.md` and notes in `.env.example`.
