# MySQL + Railway deployment

> بالعربي باختصار: المشروع بقى يشتغل على **MySQL** في الإنتاج وعلى SQLite محليًا بنفس الكود.
> على Railway: أضف خدمة MySQL، اربط المتغيرات، واضبط `DATA_DIR=/data` مع Volume للصور والإيصالات.
> شغّل `npm run db:migrate:mysql` مرة واحدة للتأكد، وبعدها `npm start`.

## 1. How the database layer works

`server/db.js` is the only place that knows which engine is in use. It exposes the same synchronous API the whole
app already uses (`db.prepare(sql).get/all/run`, `db.exec`, `db.schema`, `db.columns`, `db.tables`).

* **SQLite** (`node:sqlite`, built into Node 22) — the default locally and in every test. Nothing changed there.
* **MySQL** (`mysql2`) — production. `mysql2` is async, so a single worker thread (`server/mysql-worker.js`) owns the
  pool and the main thread talks to it over a `SharedArrayBuffer` with `Atomics.wait`, which keeps every route
  synchronous. The consequence is one blocking hop per query; for this app's traffic that is invisible, and it is the
  reason the 900 lines of route logic did not have to be rewritten into async code.
* Transactions: `db.exec('BEGIN IMMEDIATE')` is translated to `START TRANSACTION` and pinned to one pooled connection
  until `COMMIT`/`ROLLBACK`. This is only safe because **no `await` happens inside a transaction** in this codebase;
  `tests/mysql-schema.test.js` enforces that with a source scan, so a future edit cannot silently break it.

Engine selection (no code change needed between environments):

1. `DB_DRIVER=mysql|sqlite` if set (explicit wins).
2. else if `MYSQL_URL` / `DATABASE_URL` / `MYSQL_PUBLIC_URL` exists → MySQL.
3. else if `MYSQLHOST` (or `MYSQL_HOST`) exists → MySQL.
4. else → SQLite at `DATA_DIR/app.db`.

## 2. Dialect differences handled

| SQLite thing in the code | What happens on MySQL |
|---|---|
| `PRAGMA journal_mode`, `PRAGMA foreign_keys` | skipped (engine settings) |
| `PRAGMA table_info(t)` (the `ensureCol` helper) | answered from `information_schema.columns` |
| `PRAGMA foreign_key_list(t)` | answered from `information_schema.key_column_usage` |
| `PRAGMA foreign_key_check` | returns `[]` — InnoDB enforces FKs itself, and the delete route already handles FK errors |
| `sqlite_master` listing | answered from `information_schema.tables` |
| `INSERT OR IGNORE` | `INSERT IGNORE` |
| `BEGIN IMMEDIATE` | `START TRANSACTION` |
| `COLLATE NOCASE` on email | dropped (utf8mb4 default collation is case-insensitive) |
| `group_concat(x, ' | ')` | `GROUP_CONCAT(x SEPARATOR ' | ')`, and the one admin query now joins names in JS |
| `rowid` tie-breaker in 4 queries | replaced by the primary key (`id`), valid on both engines |
| `ON CONFLICT … DO UPDATE` (plan seed) | replaced by an explicit select-then-insert/update (`seedPlans`) |
| `CREATE [UNIQUE] INDEX IF NOT EXISTS` | skipped — MySQL has no such syntax; indexes live in `db/schema.mysql.sql` |
| `INTEGER PRIMARY KEY AUTOINCREMENT` | `BIGINT AUTO_INCREMENT` (SQLite DDL is never executed on MySQL: `db.schema()` is a no-op there) |
| partial unique indexes (`WHERE status='active'`) | generated `STORED` columns + a normal `UNIQUE KEY` |
| money `INTEGER` piasters | `BIGINT` piasters (never `DECIMAL`-as-float, never `FLOAT`) |

`db/schema.mysql.sql` is the MySQL source of truth: 22 tables, foreign keys, indexes, the three seeded plans, and the
two generated-column unique constraints. It runs on every boot (`CREATE TABLE IF NOT EXISTS`, idempotent).

## 3. Railway: step by step

1. **Push the project** to GitHub and create a Railway project from the repo.
2. **Add the database**: *New → Database → MySQL*. Railway creates the service and its variables.
3. **Connect the app service to it.** In the app service → *Variables*, add one of:
   * `MYSQL_URL` = `${{MySQL.MYSQL_URL}}` (recommended), **or**
   * the individual ones Railway injects: `MYSQLHOST`, `MYSQLPORT`, `MYSQLUSER`, `MYSQLPASSWORD`, `MYSQLDATABASE`.
   The app reads them in that order; no code change is needed.
4. **Build/start commands**: build `npm run build`, start `npm start`.
5. **Uploads and receipts are files, not rows.** Add a **Volume** mounted at `/data` and set `DATA_DIR=/data`.
   Without it, stadium images and transfer receipts disappear on every deploy (the database itself is safe in MySQL).
6. **First run**: the schema is applied automatically at boot and the six seed stadiums are inserted when the
   `stadiums` table is empty. To do it explicitly and see the result:
   ```bash
   npm run db:migrate:mysql
   ```
   It prints the table list and the seeded plans (`premium=50000 piasters/90 days/0bp`, `free=0/0/1000bp`).
7. **Check it took the MySQL path**: the log line `[قاعدة البيانات] MySQL — …` appears at startup. If you see
   `[قاعدة البيانات] SQLite — …`, the app did not see the variables.
8. **Everything else** (Paymob keys, `APP_URL`, SMTP, admin password) is set exactly as before — see
   `docs/PAYMENTS.md` and `.env.example`.

### Optional environment variables

```ini
DB_DRIVER=mysql          # force MySQL even if detection is ambiguous
MYSQL_POOL=8             # pooled connections (default 8)
# MYSQL_URL=mysql://user:pass@host:3306/railway
# or MYSQLHOST=... MYSQLPORT=... MYSQLUSER=... MYSQLPASSWORD=... MYSQLDATABASE=...
```

## 4. Migrating existing SQLite data (optional)

The app does not move old SQLite rows by itself. If the current SQLite database has real bookings you want to keep,
dump it with a small script (read `DATA_DIR/app.db`, insert into MySQL in FK order: users → stadiums → bookings →
booking_slots → payments → manual_payments → trust_events → finance tables). Do it once, before switching
`DB_DRIVER`, and verify counts per table. For a fresh launch (the expected case here) you do not need this.

## 5. Backups and rollback

* Railway MySQL: use the service's backup/snapshot feature before any migration.
* Schema changes: add a numbered file in `db/migrations/` (see its README) and run `npm run db:migrate:mysql`.
* Rollback of code: redeploy the previous release. The schema is additive, so old code keeps working.
* Rollback of data: restore the snapshot. Do not edit `financial_transactions` rows; write a compensating
  `adjustment` entry instead, so the ledger stays auditable.

## 6. What was and was not executed

Executed here:

* All 543 SQLite-path assertions (API, payments, finance, manual, trust, QR, email, Google) on the new `server/db.js`.
* `tests/mysql-schema.test.js`: parses `db/schema.mysql.sql` and **289 SQL statements extracted from `server/*.js`**
  with a MySQL dialect parser; compares the MySQL schema against the tables/columns the app actually creates on
  SQLite; asserts every money column is `BIGINT`, that no `await` sits inside a transaction, and that Railway's
  variable shapes are read correctly.
* The MySQL code path itself up to a real TCP connect: `DB_DRIVER=mysql MYSQLHOST=127.0.0.1 MYSQLPORT=…` starts the
  worker, loads `mysql2`, attempts the connection and fails fast with
  `تعذّر الاتصال بـMySQL: فشل الاتصال بـMySQL: connect ECONNREFUSED 127.0.0.1:3399`.

Not executed: a live MySQL server. This environment has the MySQL **client** only (`mysql 8.0.46`), no server and no
root to install one, so no query was run against a real MySQL engine. That is the one gap between this build and a
deploy: run `npm run db:migrate:mysql` against the Railway database once (it prints the tables and plans) and open
the site; if anything is wrong it fails loudly at startup rather than silently.
