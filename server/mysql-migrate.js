'use strict';
/* تشغيل مخطط MySQL وملفات الترحيل يدويًا (أو من أمر النشر):
     npm run db:migrate:mysql
   - يقرأ .env ثم متغيرات البيئة (MYSQL_URL أو MYSQLHOST/MYSQLUSER/MYSQLPASSWORD/MYSQLDATABASE).
   - ينفّذ db/schema.mysql.sql (idempotent) ثم كل ملفات db/migrations/*.sql بالترتيب.
   - لا يحذف شيئًا ولا يعدّل بيانات قائمة إلا بما تكتبه أنت في ملفات الترحيل. */
const fs = require('fs'), path = require('path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* لا يوجد .env */ }
const { mysqlConfigFromEnv } = require('./db');
const mysql = require('mysql2/promise');

function poolOptions(c) {
  const base = { waitForConnections: true, connectionLimit: 2, charset: 'utf8mb4', multipleStatements: true, timezone: 'Z' };
  if (!c.uri) return Object.assign(base, c);
  const u = new URL(c.uri);
  return Object.assign(base, { host: u.hostname, port: +(u.port || 3306), user: decodeURIComponent(u.username || ''),
    password: decodeURIComponent(u.password || ''), database: decodeURIComponent(u.pathname.replace(/^\//, '') || '') });
}

(async () => {
  const cfg = mysqlConfigFromEnv(process.env);
  if (!cfg) { console.error('لا توجد إعدادات MySQL: ضع MYSQL_URL أو MYSQLHOST/MYSQLUSER/MYSQLPASSWORD/MYSQLDATABASE.'); process.exit(1); }
  const pool = mysql.createPool(poolOptions(cfg));
  const conn = await pool.getConnection();
  try {
    const files = [path.join(__dirname, '..', 'db', 'schema.mysql.sql')];
    const dir = path.join(__dirname, '..', 'db', 'migrations');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) files.push(path.join(dir, f));
    for (const f of files) {
      const sql = fs.readFileSync(f, 'utf8');
      process.stdout.write('[ترحيل] ' + path.basename(f) + ' ... ');
      await conn.query(sql);
      console.log('تم');
    }
    const [rows] = await conn.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name");
    const [plans] = await conn.query('SELECT id, price_cents, duration_days, commission_bp FROM subscription_plans ORDER BY sort');
    console.log('\nالجداول (' + rows.length + '): ' + rows.map(r => r.t).join(', '));
    console.log('الخطط: ' + plans.map(p => p.id + '=' + p.price_cents + ' قرش/' + p.duration_days + ' يوم/عمولة ' + p.commission_bp + 'bp').join(' | '));
    console.log('\nجاهز. شغّل الخادم بـ DB_DRIVER=mysql (أو اتركه يكتشف MYSQL_URL تلقائيًا).');
  } finally { conn.release(); await pool.end(); }
})().catch(e => { console.error('\nفشل الترحيل: ' + e.message); process.exit(1); });
