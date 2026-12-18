# Database, migrations and rollback

## Two schemas, one set of queries

The app now runs on **either** engine with the same code (see `docs/MYSQL.md`):

* SQLite locally and in tests: tables are created inline by `db.schema(...)` in `server.js`, `payments.js`,
  `manual.js` and `finance.js`, and versioned through the `MIGRATIONS` list below.
* MySQL in production: `db/schema.mysql.sql` is the source of truth (22 tables, FKs, indexes, seeded plans,
  generated columns for the partial-unique rules) and is applied at every boot. `db/migrations/*.sql` holds later
  changes; run them with `npm run db:migrate:mysql`.

`tests/mysql-schema.test.js` fails the build if the MySQL schema drifts from the tables/columns the app creates on
SQLite, so the two cannot silently diverge.

## Which database this project used before (SQLite details)

`server/server.js` opens **SQLite** with Node's built-in `node:sqlite` (`DatabaseSync`) at `DATA_DIR/app.db`. There is no MySQL driver, no `mysql2`, and no MySQL server in this environment. The brief mentions MySQL; the code was written against the database the project really has. If you later move to MySQL, the mapping is mechanical:

| SQLite here | MySQL |
|---|---|
| `INTEGER` money columns, value = piasters | `BIGINT` piasters (or `DECIMAL(12,2)` — never `FLOAT`/`DOUBLE`) |
| `TEXT` ids (`BK-…`, `PAY-…`, `SUB-…`, `RF-…`, `ST-…`) | `VARCHAR(24)` primary keys |
| `INTEGER` epoch-millisecond timestamps | `BIGINT` (same values) or `DATETIME(3)` |
| `CHECK(status IN(…))` | `ENUM(…)` or the same `CHECK` (MySQL 8.0.16+) |
| partial unique index (`WHERE status='active'`) | MySQL 8 has no partial indexes: use a generated column + unique index |

## How migrations run

`server/finance.js` holds a numbered list (`MIGRATIONS`) applied at startup inside a transaction, each recorded in `meta` as `migration:<id>`:

| id | What it does |
|---|---|
| `finance-001-schema` | creates `subscription_plans`, `owner_subscriptions`, `subscription_payments`, `commission_records`, `financial_transactions`, `refund_requests`, `owner_settlements`, `finance_events` (+ indexes) |
| `finance-002-booking-snapshot` | adds `bookings.plan_id / plan_name / commission_bp / commission_cents / owner_cents / refunded_cents` |
| `finance-003-plans` | seeds Premium (50000 piasters, 90 days, 0 bp) and Free (0, 0 days, 1000 bp = 10%) and the internal Platform plan (10000 bp) |

Applied migrations are logged once: `[الترحيل] تم تطبيق finance-001-schema`. Running the server again applies nothing twice.

## Safe rollback strategy

1. **Before any schema change on real data**: stop the server and copy the database file (`DATA_DIR/app.db`, plus `-wal`/`-shm` if present). SQLite backup is a file copy while the server is stopped.
2. Code rollback: deploy the previous release. Every new table is additive and the new columns have defaults, so the old code keeps running (it ignores them). No existing column was renamed or dropped.
3. Schema rollback in development: `finance._rollback()` (exported) drops the finance tables in reverse order and clears their `meta` rows:

   ```bash
   node -e "const f=require('./server/finance');"   # creating it applies migrations
   ```

   To drop everything the feature added (empty/dev databases only — this deletes the financial history):

   ```bash
   node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.env.DATA_DIR?process.env.DATA_DIR+'/app.db':'server/data/app.db');
   for(const t of ['finance_events','owner_settlements','refund_requests','financial_transactions','commission_records','subscription_payments','owner_subscriptions','subscription_plans']) db.exec('DROP TABLE IF EXISTS '+t);
   db.exec(\"DELETE FROM meta WHERE k LIKE 'migration:finance-%'\");"
   ```

   The added `bookings` columns are intentionally **not** dropped: SQLite `DROP COLUMN` would rewrite the bookings table and can lose data. Leaving them is harmless (defaults are 0/'').
4. Data-level rollback for a wrong settlement or refund: do **not** edit `financial_transactions` rows. Write a compensating entry (`adjustment`, negative or positive) from the admin API/ledger, so the history stays auditable.

## Invariants worth keeping if you change the schema

* Money: `INTEGER` piasters everywhere. `commission_bp` is basis points (`1000` = 10%). No floats anywhere in the money path (`tests/finance.test.js` asserts the column types).
* One `commission_records` row per booking (`UNIQUE(booking_id)`), one ledger row per event (`idempotency_key UNIQUE`).
* At most one `active` subscription per owner (partial unique index) and at most one open refund request per booking.
* Bookings keep their plan/commission snapshot forever; only future bookings see a new plan.
