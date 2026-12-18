"use strict";
/* عامل MySQL: يملك تجمّع الاتصالات (pool) وينفّذ الاستعلامات التي يرسلها الخيط الرئيسي عبر جسر متزامن.
   الخيط الرئيسي ينتظر على SharedArrayBuffer، فنبقى متزامنين كما هو حال SQLite — بلا تغيير في أي مسار بالموقع. */
const { parentPort, workerData } = require("worker_threads");
const mysql = require("mysql2/promise");

const ctrl = new Int32Array(workerData.ctrl),
  data = new Uint8Array(workerData.data);

function reply(obj, failed) {
  const buf = Buffer.from(
    JSON.stringify(obj === undefined ? null : obj),
    "utf8",
  );
  if (buf.length > data.length) {
    const err = Buffer.from(
      JSON.stringify({
        message: "نتيجة الاستعلام أكبر من المخزن المشترك (32MB)",
      }),
      "utf8",
    );
    data.set(err.subarray(0, data.length), 0);
    Atomics.store(ctrl, 1, Math.min(err.length, data.length));
    Atomics.store(ctrl, 2, 1);
  } else {
    data.set(buf, 0);
    Atomics.store(ctrl, 1, buf.length);
    Atomics.store(ctrl, 2, failed ? 1 : 0);
  }
  Atomics.store(ctrl, 0, 1);
  Atomics.notify(ctrl, 0);
}

function poolConfig(c) {
  const base = {
    waitForConnections: true,
    connectionLimit: 8,
    charset: "utf8mb4",
    timezone: "Z",
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false,
    namedPlaceholders: false,
    allowPublicKeyRetrieval: true,
  };
  if (!c.uri) return Object.assign(base, c);
  const u = new URL(c.uri);
  return Object.assign(
    base,
    {
      host: u.hostname,
      port: +(u.port || 3306),
      user: decodeURIComponent(u.username || ""),
      password: decodeURIComponent(u.password || ""),
      database: decodeURIComponent(u.pathname.replace(/^\//, "") || ""),
      ssl: /ssl-mode=REQUIRED|sslmode=require/i.test(c.uri)
        ? { rejectUnauthorized: false }
        : undefined,
    },
    { connectionLimit: c.connectionLimit || 8 },
  );
}

let pool = null,
  txConn = null;

(async () => {
  try {
    pool = mysql.createPool(poolConfig(workerData.config));
    const probe = await pool.getConnection(); // يفشل مبكرًا إن كانت البيانات أو الشبكة غير صحيحة
    await probe.query("SELECT 1");
    probe.release();
    Atomics.store(ctrl, 3, 1);
    Atomics.notify(ctrl, 3);
  } catch (e) {
    console.error("[قاعدة البيانات] فشل الاتصال بـMySQL: " + e.message);
    const err = Buffer.from(
      JSON.stringify({ message: "فشل الاتصال بـMySQL: " + e.message }),
      "utf8",
    );
    data.set(err.subarray(0, Math.min(err.length, data.length)), 0);
    Atomics.store(ctrl, 1, Math.min(err.length, data.length));
    Atomics.store(ctrl, 2, 1);
    Atomics.store(ctrl, 3, -1);
    Atomics.notify(ctrl, 3);
    return;
  }

  parentPort.on("message", async (msg) => {
    try {
      if (msg.kind === "begin") {
        if (txConn) throw new Error("معاملة مفتوحة بالفعل");
        txConn = await pool.getConnection();
        await txConn.beginTransaction();
        return reply({ ok: true });
      }
      if (msg.kind === "commit" || msg.kind === "rollback") {
        if (!txConn) return reply({ ok: true });
        try {
          msg.kind === "commit"
            ? await txConn.commit()
            : await txConn.rollback();
        } finally {
          txConn.release();
          txConn = null;
        }
        return reply({ ok: true });
      }
      if (msg.kind === "close") {
        if (txConn) {
          try {
            await txConn.rollback();
          } catch (e) {}
          txConn.release();
          txConn = null;
        }
        await pool.end();
        return reply({ ok: true });
      }
      if (msg.kind === "columns") {
        const [rows] = await pool.query(
          "SELECT COLUMN_NAME AS name, DATA_TYPE AS type FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? ORDER BY ORDINAL_POSITION",
          [msg.table],
        );
        return reply(rows);
      }
      if (msg.kind === "tables") {
        const [rows] = await pool.query(
          "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE'",
        );
        return reply(rows);
      }
      if (msg.kind === "foreignKeys") {
        const [rows] = await pool.query(
          `SELECT referenced_table_name AS \`table\`, column_name AS \`from\` FROM information_schema.key_column_usage
          WHERE table_schema=DATABASE() AND table_name=? AND referenced_table_name IS NOT NULL`,
          [msg.table],
        );
        return reply(rows);
      }
      /* استعلام عادي: get / all / run / exec */
      const conn = txConn || pool;
      const [res] = await conn.query(
        msg.sql,
        msg.params && msg.params.length ? msg.params : undefined,
      );
      if (msg.mode === "run" || msg.mode === "exec")
        return reply({
          changes: res.affectedRows || 0,
          insertId: res.insertId || 0,
        });
      if (msg.mode === "get")
        return reply(Array.isArray(res) ? res[0] || null : res || null);
      return reply(Array.isArray(res) ? res : []);
    } catch (e) {
      try {
        if (txConn) {
          await txConn.rollback();
          txConn.release();
          txConn = null;
        }
      } catch (e2) {}
      reply({ message: e.message, code: e.code }, true);
    }
  });
})();
