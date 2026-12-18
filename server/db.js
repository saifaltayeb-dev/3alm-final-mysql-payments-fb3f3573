'use strict';
/* طبقة قاعدة البيانات — واجهة واحدة (متزامنة) تعمل على SQLite محليًا وعلى MySQL في الإنتاج.
   السبب: كل مسارات الموقع مكتوبة بشكل متزامن (db.prepare(...).get/all/run) منذ البداية.
   - SQLite: node:sqlite المدمج (بلا حزم) — الوضع الافتراضي محليًا وفي الاختبارات.
   - MySQL: mysql2 عبر عامل (worker) واحد، مع جسر متزامن (Atomics.wait) فتبقى كل الاستعلامات كما هي.
   قواعد أمان مهمة:
   - لا يوجد await بين BEGIN وCOMMIT في أي مكان (اختبار tests/mysql-schema.test.js يتحقق من ذلك)،
     لذلك لا يمكن لطلبين أن يتشاركا نفس المعاملة.
   - المبالغ أعداد صحيحة (BIGINT) في MySQL وINTEGER في SQLite؛ لا DECIMAL عشري ولا FLOAT. */
const fs = require('fs'), path = require('path');

const DIALECTS = ['sqlite', 'mysql'];

/* أي استعلام لا معنى له على MySQL (إعدادات SQLite) أو يجب ترجمته */
function toMysql(sql) {
  let s = String(sql).trim();
  if (/^PRAGMA\s+(journal_mode|foreign_keys|synchronous|busy_timeout)/i.test(s)) return null;   // إعدادات خاصة بـSQLite
  /* الفهارس على MySQL تُنشأ داخل db/schema.mysql.sql (MySQL لا يعرف CREATE INDEX IF NOT EXISTS) */
  if (/^CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS/i.test(s)) return null;
  s = s.replace(/\bINSERT\s+OR\s+IGNORE\b/gi, 'INSERT IGNORE');
  s = s.replace(/\bINSERT\s+OR\s+REPLACE\b/gi, 'REPLACE');
  s = s.replace(/\bCOLLATE\s+NOCASE\b/gi, '');
  s = s.replace(/\bBEGIN\s+IMMEDIATE\b/gi, 'START TRANSACTION');
  s = s.replace(/\bAUTOINCREMENT\b/gi, 'AUTO_INCREMENT');
  s = s.replace(/group_concat\(\s*([^,()]+?)\s*,\s*'([^']*)'\s*\)/gi, "GROUP_CONCAT($1 SEPARATOR '$2')");
  return s;
}

function normParams(params) {
  return (params || []).map(v => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return v.getTime();
    return v;
  });
}

/* ---------------- SQLite (المسار المحلي والاختبارات) ---------------- */
function sqliteDb({ file }) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  const wrap = sql => ({
    get: (...a) => raw.prepare(sql).get(...normParams(a)),
    all: (...a) => raw.prepare(sql).all(...normParams(a)),
    run: (...a) => { const r = raw.prepare(sql).run(...normParams(a)); return { changes: r.changes, lastInsertRowid: r.lastInsertRowid }; }
  });
  return {
    dialect: 'sqlite', raw,
    prepare: sql => wrap(sql),
    exec: sql => raw.exec(sql),
    schema: sql => raw.exec(sql),          // DDL محلية
    columns: table => raw.prepare('PRAGMA table_info(' + table + ')').all().map(c => ({ name: c.name, type: c.type })),
    tables: () => raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name),
    foreignKeys: table => raw.prepare('PRAGMA foreign_key_list("' + String(table).replace(/"/g, '""') + '")').all().map(f => ({ table: f.table, from: f.from })),
    foreignKeyCheck: () => raw.prepare('PRAGMA foreign_key_check').all(),
    close: () => raw.close()
  };
}

/* ---------------- MySQL (الإنتاج) ---------------- */
function mysqlDb({ config, schemaFile }) {
  const { Worker } = require('worker_threads');
  let mysql = null;
  try { mysql = require('mysql2'); } catch (e) { mysql = null; }
  if (!mysql) throw new Error('حزمة mysql2 غير مثبتة. شغّل: npm install mysql2   (أو استخدم DB_DRIVER=sqlite محليًا)');

  const CTRL_BYTES = 16, DATA_BYTES = 32 * 1024 * 1024;
  const ctrlSab = new SharedArrayBuffer(CTRL_BYTES), dataSab = new SharedArrayBuffer(DATA_BYTES);
  const ctrl = new Int32Array(ctrlSab), data = new Uint8Array(dataSab);
  const worker = new Worker(path.join(__dirname, 'mysql-worker.js'), {
    workerData: { ctrl: ctrlSab, data: dataSab, config }
  });
  worker.unref();

  let closed = false;
  worker.on('error', e => { console.error('[قاعدة البيانات] خطأ في عامل MySQL: ' + e.message); });

  /* انتظار جاهزية الاتصال (بداية التشغيل) */
  Atomics.wait(ctrl, 3, 0, 30000);
  if (Atomics.load(ctrl, 3) !== 1) {
    let why = '';
    const len = Atomics.load(ctrl, 1);
    if (len > 0) { try { why = (JSON.parse(Buffer.from(data.buffer, 0, len).toString('utf8')) || {}).message || ''; } catch (e) { /* تجاهل */ } }
    worker.terminate();
    throw new Error('تعذّر الاتصال بـMySQL: ' + (why || 'لا رد خلال 30 ثانية — راجع MYSQL_URL/MYSQLHOST والمنفذ وكلمة المرور'));
  }

  function call(payload) {
    if (closed) throw new Error('قاعدة البيانات مغلقة');
    Atomics.store(ctrl, 0, 0); Atomics.store(ctrl, 1, 0); Atomics.store(ctrl, 2, 0);
    worker.postMessage(payload);
    const res = Atomics.wait(ctrl, 0, 0, 60000);
    if (res === 'timed-out') throw new Error('انتهت مهلة استعلام MySQL (60 ثانية)');
    const len = Atomics.load(ctrl, 1), failed = Atomics.load(ctrl, 2) === 1;
    let out = null;
    if (len > 0) {
      try { out = JSON.parse(Buffer.from(data.buffer, 0, len).toString('utf8')); }
      catch (e) { throw new Error('رد غير صالح من عامل MySQL'); }
    }
    if (failed) { const err = new Error((out && out.message) || 'خطأ في MySQL'); err.code = out && out.code; throw err; }
    return out;
  }

  const isTxBegin = s => /^(START TRANSACTION|BEGIN)\b/i.test(s);
  const isTxEnd = s => /^(COMMIT|ROLLBACK)\b/i.test(s);

  function query(sql, params, mode) {
    let s = toMysql(sql);
    if (s === null) return mode === 'all' ? [] : mode === 'run' ? { changes: 0, lastInsertRowid: 0 } : undefined;
    /* استعلامات خاصة بـSQLite تُترجم إلى information_schema */
    let m;
    if ((m = /^PRAGMA\s+table_info\((['"]?)(\w+)\1\)$/i.exec(s))) {
      return call({ kind: 'columns', table: m[2] }).map(c => ({ name: c.name, type: c.type }));
    }
    if (/sqlite_master/i.test(s)) {
      return call({ kind: 'tables' }).map(r => ({ name: r.name }));
    }
    if ((m = /^PRAGMA\s+foreign_key_list\(['"]?(\w+)['"]?\)$/i.exec(s))) {
      return call({ kind: 'foreignKeys', table: m[1] }).map(f => ({ table: f.table, from: f.from }));
    }
    if (/^PRAGMA\s+foreign_key_check/i.test(s)) return [];   // MySQL يفرض المفاتيح بنفسه
    return call({ kind: 'query', sql: s, params: normParams(params), mode });
  }

  const api = {
    dialect: 'mysql',
    prepare: sql => ({
      get: (...a) => { const r = query(sql, a, 'get'); return r; },
      all: (...a) => { const r = query(sql, a, 'all'); return r || []; },
      run: (...a) => { const r = query(sql, a, 'run') || {}; return { changes: r.changes || 0, lastInsertRowid: Number(r.insertId || 0) }; }
    }),
    exec: sql => {
      const stmts = String(sql).split(/;\s*(?=(?:[^'"]|'[^']*'|"[^"]*")*$)/).map(s => s.trim()).filter(Boolean);
      for (const s of stmts) {
        if (/^PRAGMA/i.test(s) && toMysql(s) === null) continue;
        if (isTxBegin(s)) { call({ kind: 'begin' }); continue; }
        if (isTxEnd(s)) { call({ kind: /^ROLLBACK/i.test(s) ? 'rollback' : 'commit' }); continue; }
        query(s, [], 'exec');
      }
      return true;
    },
    /* DDL المحلية لا تُنفَّذ على MySQL: مخطط MySQL كامل في db/schema.mysql.sql ويُطبَّق عند التشغيل */
    schema: () => {},
    columns: table => query('PRAGMA table_info(' + table + ')', [], 'all'),
    tables: () => call({ kind: 'tables' }).map(r => r.name),
    foreignKeys: table => query('PRAGMA foreign_key_list(' + table + ')', [], 'all'),
    foreignKeyCheck: () => [],
    close: () => { closed = true; try { call({ kind: 'close' }); } catch (e) { /* تجاهل */ } worker.terminate(); }
  };

  if (schemaFile && fs.existsSync(schemaFile)) {
    const sql = fs.readFileSync(schemaFile, 'utf8');
    console.log('[قاعدة البيانات] تطبيق مخطط MySQL: ' + path.basename(schemaFile));
    api.exec(sql);
  }
  return api;
}

/* اختيار المحرك: DB_DRIVER صريح، وإلا MySQL إن وُجدت متغيراتها، وإلا SQLite */
function mysqlConfigFromEnv(env) {
  const url = (env.MYSQL_URL || env.DATABASE_URL || env.MYSQL_PUBLIC_URL || '').trim();
  if (url) return { uri: url };
  if ((env.MYSQLHOST || env.MYSQL_HOST || '').trim()) {
    return {
      host: env.MYSQLHOST || env.MYSQL_HOST, port: +(env.MYSQLPORT || env.MYSQL_PORT || 3306),
      user: env.MYSQLUSER || env.MYSQL_USER, password: env.MYSQLPASSWORD || env.MYSQL_PASSWORD || '',
      database: env.MYSQLDATABASE || env.MYSQL_DATABASE || env.MYSQL_DB || 'railway'
    };
  }
  return null;
}

function createDb({ env = process.env, dataDir, schemaFile } = {}) {
  const want = String(env.DB_DRIVER || '').trim().toLowerCase();
  const mysqlCfg = mysqlConfigFromEnv(env);
  const driver = DIALECTS.includes(want) ? want : (mysqlCfg ? 'mysql' : 'sqlite');
  if (driver === 'mysql') {
    if (!mysqlCfg) throw new Error('DB_DRIVER=mysql لكن لا توجد إعدادات اتصال (MYSQL_URL أو MYSQLHOST/MYSQLUSER/MYSQLPASSWORD/MYSQLDATABASE).');
    const cfg = mysqlCfg.uri
      ? Object.assign({ uri: mysqlCfg.uri }, { connectionLimit: +(env.MYSQL_POOL || 8), waitForConnections: true, charset: 'utf8mb4', timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false, multipleStatements: false, dateStrings: false })
      : Object.assign({}, mysqlCfg, { connectionLimit: +(env.MYSQL_POOL || 8), waitForConnections: true, charset: 'utf8mb4', timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false, multipleStatements: false });
    const db = mysqlDb({ config: cfg, schemaFile });
    console.log('[قاعدة البيانات] MySQL — ' + (mysqlCfg.uri ? (String(mysqlCfg.uri).replace(/\/\/[^@]*@/, '//***@')) : mysqlCfg.user + '@' + mysqlCfg.host + '/' + mysqlCfg.database));
    return db;
  }
  const file = path.join(dataDir || path.join(__dirname, 'data'), env.DB_FILE || 'app.db');
  console.log('[قاعدة البيانات] SQLite — ' + file);
  return sqliteDb({ file });
}

module.exports = { createDb, mysqlConfigFromEnv, toMysql, normParams, sqliteDb, mysqlDb };
