# MySQL migrations

`db/schema.mysql.sql` is the base schema and is applied on every boot (idempotent: `CREATE TABLE IF NOT EXISTS`).

For later changes, add a numbered file here, e.g. `001_add_owner_iban.sql`, containing plain MySQL statements
(`ALTER TABLE … ADD COLUMN …`, `CREATE INDEX …`). Run them with:

```bash
npm run db:migrate:mysql
```

The runner applies `db/schema.mysql.sql` first, then every `*.sql` in this folder in filename order. Keep each file
idempotent where MySQL allows it (`ADD COLUMN` is not, so guard it with a check or apply it once and rename the file
to `.applied`). Take a snapshot (`mysqldump`) before running anything on production data.
