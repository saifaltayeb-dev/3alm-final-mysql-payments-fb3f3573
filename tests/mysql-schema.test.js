/* تحقق مخطط MySQL واللهجة (dialect) بلا خادم MySQL:
   1) مخطط db/schema.mysql.sql يُقرأ ويُحلَّل بمحلّل MySQL — كل عبارة يجب أن تكون صحيحة.
   2) الجداول والأعمدة في مخطط MySQL يجب أن تطابق ما ينشئه التطبيق فعليًا على SQLite.
   3) كل استعلام في server/*.js (بعد الترجمة إلى MySQL) يُحلَّل بمحلّل MySQL.
   4) لا يوجد await بين BEGIN وCOMMIT (وإلا يمكن لطلبين أن يتشاركا معاملة على MySQL).
   التشغيل: node --no-warnings tests/mysql-schema.test.js */
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
let Parser;
try { ({ Parser } = require('node-sql-parser')); }
catch (e) {
  console.error('هذا الاختبار يحتاج حزمة node-sql-parser (حزمة تطوير فقط).\nشغّل: npm install   ثم أعد المحاولة.\n');
  process.exit(2);
}
const { toMysql } = require('../server/db');
const parser = new Parser();
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };

function parseMysql(sql) { return parser.astify(sql, { database: 'mysql' }); }

/* ---------- 1) مخطط MySQL ---------- */
const schemaSql = fs.readFileSync(path.join(ROOT, 'db', 'schema.mysql.sql'), 'utf8');
const statements = schemaSql.split(/;\s*(?=(?:[^'"`]|'[^']*'|"[^"]*"|`[^`]*`)*$)/).map(s => s.trim()).filter(s => s && !/^--/.test(s));
let badStmt = null;
for (const st of statements) {
  try { parseMysql(st); } catch (e) { badStmt = badStmt || (st.slice(0, 80) + ' :: ' + e.message.slice(0, 120)); }
}
ok('every statement in db/schema.mysql.sql parses as MySQL', !badStmt, badStmt);

const mysqlTables = {};
for (const m of schemaSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(\w+)\s*\(([\s\S]*?)\n\)\s*ENGINE/g)) {
  const cols = {};
  for (const line of m[2].split('\n')) {
    const c = /^\s{2}(\w+)\s+([A-Z]+(?:\([^)]*\))?)/.exec(line);
    if (c && !/^(KEY|UNIQUE|CONSTRAINT|PRIMARY|FOREIGN)$/i.test(c[1])) cols[c[1]] = c[2].toUpperCase();
  }
  mysqlTables[m[1]] = cols;
}
ok('schema declares the 20 tables the app uses', Object.keys(mysqlTables).length >= 20, Object.keys(mysqlTables).join(','));

const moneyCols = [];
for (const [t, cols] of Object.entries(mysqlTables))
  for (const [c, ty] of Object.entries(cols))
    if (/cents|_amount$|^price$|^amount$/.test(c) && !(t === 'trust_events')) moneyCols.push([t, c, ty]);   // delta نقاط ثقة لا مال
ok('every money column is BIGINT (never FLOAT/DOUBLE/DECIMAL)', moneyCols.length > 0 && moneyCols.every(([, , ty]) => ty === 'BIGINT'),
  moneyCols.filter(([, , ty]) => ty !== 'BIGINT').map(x => x.join(':')).join(', '));
const floatCols = [];
for (const [t, cols] of Object.entries(mysqlTables)) for (const [c, ty] of Object.entries(cols)) if (/FLOAT|DOUBLE|DECIMAL/.test(ty)) floatCols.push(t + '.' + c);
ok('the only floating columns are rating/lat/lng (never money)', floatCols.sort().join(',') === 'stadiums.lat,stadiums.lng,stadiums.rating', floatCols.join(', '));
ok('partial-index semantics replaced by generated unique columns',
  /active_owner\s+BIGINT GENERATED ALWAYS AS \(IF\(status = 'active'/.test(schemaSql) && /open_booking\s+VARCHAR\(24\) GENERATED ALWAYS AS/.test(schemaSql));

/* ---------- 2) مقارنة المخطط بما ينشئه التطبيق على SQLite ---------- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-mysql-')), PORT = 4600 + Math.floor(Math.random() * 200);
const srv = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99' }), cwd: dir });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
(async () => {
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const lite = new DatabaseSync(path.join(dir, 'app.db'));
  const liteTables = lite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  srv.kill();
  const missing = liteTables.filter(t => !mysqlTables[t]);
  ok('every table created by the app exists in the MySQL schema', missing.length === 0, missing.join(', '));

  const colProblems = [];
  for (const t of liteTables) {
    if (!mysqlTables[t]) continue;
    for (const c of lite.prepare('PRAGMA table_info(' + t + ')').all())
      if (!mysqlTables[t][c.name]) colProblems.push(t + '.' + c.name);
  }
  ok('every column the app writes exists in the MySQL schema', colProblems.length === 0, colProblems.join(', '));
  const extra = [];
  for (const t of Object.keys(mysqlTables)) for (const c of Object.keys(mysqlTables[t])) {
    const isGenerated = /GENERATED/.test(schemaSql.split('CREATE TABLE IF NOT EXISTS ' + t)[1] || '');
    if (!isGenerated && !liteTables.includes(t)) extra.push(t + '.' + c);
  }
  ok('MySQL schema has no table the app never creates', extra.length === 0, extra.slice(0, 5).join(', '));

  /* ---------- 3) كل استعلام في الكود يُحلَّل كـMySQL ---------- */
  const files = fs.readdirSync(path.join(ROOT, 'server')).filter(f => f.endsWith('.js') && f !== 'db.js' && f !== 'mysql-worker.js');
  const bad = [];
  let checked = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, 'server', f), 'utf8');
    /* نلتقط السلاسل الحرفية التي تُمرَّر إلى prepare/exec فقط (لا db.schema: تلك DDL خاصة بـSQLite) */
    for (const m of src.matchAll(/db\.(prepare|exec)\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)) {
      let sql = m[2].slice(1, -1).replace(/\\'/g, "'").replace(/\\"/g, '"');
      if (sql.includes('${') || sql.length < 18) continue;
      if (/^(WHERE|AND|OR|ORDER|LIMIT|FROM|,)/i.test(sql.trim())) continue;   // شظايا تُدمج مع ثابت
      if (/PRAGMA/i.test(sql)) continue;                                     // تُعترض وتُترجم في server/db.js
      if (/(WHERE|AND|OR|ON|BY|SET|IN|VALUES|\(|,)\s*$/i.test(sql.trim())) continue;   // سلسلة مبنية بالدمج
      if (/\\'/.test(m[2]) || sql.endsWith('\\')) continue;                        // اقتطاع عند علامة مهرّبة
      const tr = toMysql(sql);
      if (tr === null) continue;                                             // PRAGMA خاصة بـSQLite
      checked++;
      try { parseMysql(tr); } catch (e) { bad.push(f + ': ' + tr.slice(0, 70) + ' :: ' + e.message.slice(0, 90)); }
    }
  }
  ok('queries in the server parse as MySQL after translation', bad.length === 0 && checked > 60, bad.slice(0, 4).join(' || ') + ' [checked ' + checked + ']');

  /* ---------- 4) الترجمة بين اللهجتين ---------- */
  ok('INSERT OR IGNORE -> INSERT IGNORE', toMysql('INSERT OR IGNORE INTO t(a) VALUES(?)') === 'INSERT IGNORE INTO t(a) VALUES(?)');
  ok('BEGIN IMMEDIATE -> START TRANSACTION', toMysql('BEGIN IMMEDIATE') === 'START TRANSACTION');
  ok('COLLATE NOCASE dropped for MySQL', !/COLLATE/i.test(toMysql('SELECT * FROM u WHERE email=? COLLATE NOCASE')));
  ok('2-arg group_concat -> GROUP_CONCAT ... SEPARATOR', toMysql("SELECT group_concat(name, ' | ') FROM s") === "SELECT GROUP_CONCAT(name SEPARATOR ' | ') FROM s");
  ok('PRAGMA statements are skipped on MySQL', toMysql('PRAGMA journal_mode=WAL') === null && toMysql('PRAGMA foreign_keys=ON') === null);
  const survivors = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, 'server', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const m of src.matchAll(/db\.(prepare|exec)\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)) {
      const sql = m[2].slice(1, -1);
      if (/\bON CONFLICT\b|\bAUTOINCREMENT\b|\browid\b/i.test(sql) && !/sqlite_master/i.test(sql)) survivors.push(f + ': ' + sql.slice(0, 50));
    }
  }
  ok('no SQLite-only construct survives in executable SQL', survivors.length === 0, survivors.slice(0, 3).join(' | '));

  /* ---------- 5) لا await داخل معاملة ---------- */
  const txProblems = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, 'server', f), 'utf8');
    for (const m of src.matchAll(/db\.exec\('BEGIN IMMEDIATE'\)([\s\S]*?)db\.exec\('(COMMIT|ROLLBACK)'\)/g))
      if (/\bawait\b/.test(m[1])) txProblems.push(f + ': ' + m[1].trim().slice(0, 60));
  }
  ok('no await inside a transaction (required for the MySQL connection model)', txProblems.length === 0, txProblems.join(' | '));

  /* ---------- 6) الإعدادات ---------- */
  const { mysqlConfigFromEnv } = require('../server/db');
  ok('Railway individual vars are read', (() => {
    const c = mysqlConfigFromEnv({ MYSQLHOST: 'containers-us-west-1.railway.app', MYSQLPORT: '6543', MYSQLUSER: 'root', MYSQLPASSWORD: 'p', MYSQLDATABASE: 'railway' });
    return c && c.host === 'containers-us-west-1.railway.app' && c.port === 6543 && c.database === 'railway';
  })());
  ok('MYSQL_URL is preferred when present', (mysqlConfigFromEnv({ MYSQL_URL: 'mysql://u:p@h:3306/db' }) || {}).uri === 'mysql://u:p@h:3306/db');
  ok('no MySQL config -> SQLite stays the default', mysqlConfigFromEnv({}) === null);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
