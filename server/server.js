'use strict';
/* خادم 3ALM ELSHABAB — بدون أي حزم خارجية. يتطلب Node.js 22.13 أو أحدث (يستخدم node:sqlite المدمج).
   - كل التحقق والصلاحيات هنا على الخادم؛ الواجهة الأمامية للعرض فقط.
   - كلمات المرور: scrypt مع ملح عشوائي. أكواد المالكين: تُخزَّن كتجزئة SHA-256 ولا تظهر كاملة إلا لحظة إنشائها. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createDb } = require('./db');   // طبقة قاعدة البيانات: SQLite محليًا وMySQL في الإنتاج

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* لا يوجد ملف .env: نستخدم متغيرات البيئة فقط */ }
const PORT = +process.env.PORT || 3000;
const LEGACY_ROOT = path.join(__dirname, '..', 'public'), DIST = path.join(__dirname, '..', 'frontend', 'dist');   // الواجهة المبنية (React) إن وُجدت، وإلا صفحات public/ القديمة
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SECURE_COOKIE = process.env.COOKIE_SECURE === '1';
const SESSION_MS = 7 * 24 * 3600 * 1000, CANCEL_HOURS = 24, MAX_DAYS = 60, MAX_DURATION = 3, MAX_IMAGES = 8;
fs.mkdirSync(UPLOADS, { recursive: true });

const db = createDb({ env: process.env, dataDir: DATA, schemaFile: path.join(__dirname, '..', 'db', 'schema.mysql.sql') });
db.schema(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN('user','owner','admin')), pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS owner_codes(id INTEGER PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL, label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','used','revoked')), expires_at INTEGER NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, used_by INTEGER REFERENCES users(id), used_at INTEGER, replaced_by INTEGER);
CREATE TABLE IF NOT EXISTS stadiums(id TEXT PRIMARY KEY, owner_id INTEGER REFERENCES users(id), name TEXT NOT NULL, location TEXT NOT NULL, location_ar TEXT NOT NULL,
  type TEXT NOT NULL, type_label TEXT NOT NULL, players INTEGER NOT NULL, price INTEGER NOT NULL, rating REAL NOT NULL DEFAULT 0, features TEXT NOT NULL DEFAULT '[]',
  images TEXT NOT NULL DEFAULT '[]', bookable INTEGER NOT NULL DEFAULT 1, published INTEGER NOT NULL DEFAULT 1, open INTEGER NOT NULL DEFAULT 8, close INTEGER NOT NULL DEFAULT 24,
  surface TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), stadium_id TEXT NOT NULL REFERENCES stadiums(id), date TEXT NOT NULL,
  hour INTEGER NOT NULL, duration INTEGER NOT NULL, price INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'confirmed', created_at INTEGER NOT NULL, cancelled_at INTEGER);
CREATE TABLE IF NOT EXISTS booking_slots(stadium_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY(stadium_id, date, hour));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stadium_blocks(id INTEGER PRIMARY KEY, stadium_id TEXT NOT NULL REFERENCES stadiums(id) ON DELETE CASCADE, date TEXT NOT NULL, hour_from INTEGER NOT NULL, hour_to INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS trust_events(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id TEXT, kind TEXT NOT NULL, delta INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(booking_id, kind));
CREATE INDEX IF NOT EXISTS idx_trust_user ON trust_events(user_id);
CREATE INDEX IF NOT EXISTS idx_blocks ON stadium_blocks(stadium_id, date);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id); CREATE INDEX IF NOT EXISTS idx_bookings_stadium ON bookings(stadium_id);
CREATE TABLE IF NOT EXISTS auth_tokens(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('verify','reset','otp')), via TEXT, token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, kind);`);

function ensureCol(t, c, ddl) { if (!db.prepare('PRAGMA table_info(' + t + ')').all().some(x => x.name === c)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + ddl); }
ensureCol('users', 'status', "TEXT NOT NULL DEFAULT 'active'");
ensureCol('bookings', 'cancelled_by', 'TEXT');
ensureCol('bookings', 'cancel_reason', "TEXT NOT NULL DEFAULT ''");
ensureCol('stadiums', 'lat', 'REAL');   // الموقع الجغرافي (اختياري) للخريطة
ensureCol('stadiums', 'lng', 'REAL');
ensureCol('bookings', 'hold_expires_at', 'INTEGER');   // نهاية مهلة الدفع للحجز المؤقت (pending_payment)
ensureCol('bookings', 'verify_code', 'TEXT');   // رمز تحقق قصير خاص بكل حجز (يُكتب تحت رمز QR)
ensureCol('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');   // الحسابات القديمة تُعتبر مؤكدة؛ الحسابات الجديدة تبدأ 0
ensureCol('auth_tokens', 'via', 'TEXT');   // مصدر الرمز: email أو sms
ensureCol('auth_tokens', 'code_hash', 'TEXT');            // تجزئة كود التأكيد (6 أرقام) — لا يُخزَّن الكود نفسه
ensureCol('auth_tokens', 'attempts', 'INTEGER NOT NULL DEFAULT 0');   // عدد المحاولات الخاطئة للكود
ensureCol('auth_tokens', 'code_expires_at', 'INTEGER');   // انتهاء صلاحية الكود (10 دقائق)
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_verify ON bookings(verify_code)');

/* البريد والرسائل: بدون إعدادات لا يفشل شيء، الرسائل تُطبع في السجل فقط */
const mail = require('./mail'), sms = require('./sms'), google = require('./google');

const TYPES = { '11': ['Stadium 11', 22], '7': ['7-a-Side', 14], '5': ['5-a-Side', 10], indoor: ['Indoor', 10] };
const now = () => Date.now();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const pad = n => String(n).padStart(2, '0');
const pub = a => { const p = a ? a + '.' : ''; return p + 'published=1 AND (' + p + "owner_id IS NULL OR " + p + "owner_id IN (SELECT id FROM users WHERE status='active'))"; };

/* ---------- كلمات المرور ---------- */
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k)));
async function hashPw(pw) { const salt = crypto.randomBytes(16); return 'scrypt$' + salt.toString('hex') + '$' + (await scrypt(pw, salt)).toString('hex'); }
async function checkPw(pw, stored) {
  const [alg, salt, h] = String(stored).split('$'); if (alg !== 'scrypt') return false;
  const k = await scrypt(pw, Buffer.from(salt, 'hex')), b = Buffer.from(h, 'hex');
  return k.length === b.length && crypto.timingSafeEqual(k, b);
}
const DUMMY_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(64);

/* ---------- حساب المسؤول الأول + بيانات الملاعب الأولية ---------- */
async function bootstrap() {
  if (!db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
    const email = (process.env.ADMIN_EMAIL || 'admin@3almelshabab.com').toLowerCase();
    const given = process.env.ADMIN_PASSWORD, pw = given || crypto.randomBytes(12).toString('base64url');
    if (given && !pwOk(given)) { console.error('ADMIN_PASSWORD لا يحقق شروط كلمة المرور (8 أحرف على الأقل، حرف كبير وصغير ورقم).'); process.exit(1); }
    db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES(?,?,?,?,?,?)").run('Admin', email, '', 'admin', await hashPw(pw), now());
    console.log('\n=== تم إنشاء حساب المسؤول ===\n البريد: ' + email + (given ? '\n كلمة المرور: (من ADMIN_PASSWORD)' : '\n كلمة المرور: ' + pw + '   <-- تظهر مرة واحدة فقط، احفظها الآن') + '\n=============================\n');
  }
  db.exec('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)');
  if (!db.prepare('SELECT 1 FROM stadiums').get()) {
    const ins = db.prepare('INSERT INTO stadiums(id,owner_id,name,location,location_ar,type,type_label,players,price,rating,features,images,bookable,published,open,close,surface,size,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)');
    for (const s of JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-stadiums.json'), 'utf8')))
      ins.run(s.id, null, s.name, s.location, s.locationAr, s.type, s.typeLabel, s.players, s.price, s.rating, JSON.stringify(s.features), JSON.stringify([s.image]), s.bookable ? 1 : 0, s.open, s.close, s.surface, s.size, s.desc, now(), now());
  }
  /* الحجوزات القديمة التي أُنشئت قبل إضافة رمز التحقق: نمنحها رمزًا خاصًا مرة واحدة */
  const noCode = db.prepare('SELECT id FROM bookings WHERE verify_code IS NULL').all();
  for (const b of noCode) db.prepare('UPDATE bookings SET verify_code=? WHERE id=?').run(newVerifyCode(), b.id);
  if (noCode.length) console.log('تم توليد رمز تحقق لـ ' + noCode.length + ' حجز قديم');
  /* إحداثيات تقريبية للملاعب الستة الأولى (مرة واحدة فقط): تُعدَّل من لوحة التحكم، ولا تُفرض مجددًا بعد ذلك */
  if (!db.prepare("SELECT 1 FROM meta WHERE k='seed_coords'").get()) {
    for (const s of JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-stadiums.json'), 'utf8')))
      if (s.lat != null) db.prepare('UPDATE stadiums SET lat=?, lng=? WHERE id=? AND owner_id IS NULL AND lat IS NULL AND lng IS NULL').run(s.lat, s.lng, s.id);
    db.prepare("INSERT INTO meta(k,v) VALUES('seed_coords','1')").run();
  }
}

/* ---------- أدوات ---------- */
const MSG = {
  required: 'هذا الحقل مطلوب', email: 'صيغة البريد الإلكتروني غير صحيحة', phone: 'أدخل رقم موبايل مصري صحيح (مثال: 01012345678)',
  password: 'كلمة المرور 8 أحرف على الأقل وتحتوي على حرف كبير وحرف صغير ورقم'
};
const pwOk = v => typeof v === 'string' && v.length >= 8 && v.length <= 100 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v);
const emailOk = v => typeof v === 'string' && v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
const phoneOk = v => typeof v === 'string' && /^(\+?20|0)?1[0125]\d{8}$/.test(v.replace(/[\s-]/g, ''));
const text = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
class HttpError extends Error { constructor(status, msg, field, extra) { super(msg); this.status = status; this.field = field; this.extra = extra || null; } }
const bad = (msg, field) => new HttpError(400, msg, field);

function cairoNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, hour: +p.hour, wall: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) };
}
const wall = (date, hour) => Date.parse(date + 'T' + pad(hour) + ':00:00Z');
const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;

const hits = new Map();
function limited(key, max, ms) {
  const t = now(); let h = hits.get(key);
  if (!h || h.reset < t) { h = { n: 0, reset: t + ms }; hits.set(key, h); }
  if (++h.n > max) return Math.ceil((h.reset - t) / 1000);
  return 0;
}
setInterval(() => { const t = now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); db.prepare('DELETE FROM sessions WHERE expires_at<?').run(t); }, 600000).unref();
const ipOf = req => (TRUST_PROXY && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || 'x';

function send(res, status, obj, headers) { const b = JSON.stringify(obj); res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {})); res.end(b); }
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'نوع الطلب غير مدعوم'));
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > limit) { reject(new HttpError(413, 'حجم الطلب كبير جدًا')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const o = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); resolve(o && typeof o === 'object' && !Array.isArray(o) ? o : {}); } catch (e) { reject(bad('بيانات غير صالحة')); } });
    req.on('error', reject);
  });
}
function cookies(req) { const o = {}; String(req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; }
function sessionUser(req) {
  const t = cookies(req).sid; if (!t || !/^[a-f0-9]{64}$/.test(t)) return null;
  return db.prepare('SELECT u.id,u.name,u.email,u.phone,u.role,u.email_verified FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status=\'active\'').get(sha(t), now()) || null;
}
function startSession(res, userId) {
  const t = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(t), userId, now() + SESSION_MS);
  return 'sid=' + t + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + SESSION_MS / 1000 + (SECURE_COOKIE ? '; Secure' : '');
}
const pubUser = u => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, emailVerified: u.email_verified === undefined ? true : !!u.email_verified });
const needRole = (u, ...roles) => { if (!u) throw new HttpError(401, 'يجب تسجيل الدخول أولًا'); if (!roles.includes(u.role)) throw new HttpError(403, 'ليست لديك صلاحية للوصول'); };

function stadiumOut(r) {
  const images = JSON.parse(r.images);
  return { id: r.id, name: r.name, location: r.location, locationAr: r.location_ar, type: r.type, typeLabel: r.type_label, players: r.players, price: r.price, rating: r.rating,
    features: JSON.parse(r.features), image: images[0] || 'images/placeholder.svg', images, bookable: !!r.bookable, published: !!r.published, open: r.open, close: r.close,
    surface: r.surface, size: r.size, desc: r.description, lat: r.lat == null ? null : r.lat, lng: r.lng == null ? null : r.lng };
}
const bookingOut = r => ({ id: r.id, verifyCode: r.verify_code || null, userId: r.user_id, stadiumId: r.stadium_id, stadiumName: r.stadium_name, date: r.date, hour: r.hour, duration: r.duration, price: r.price, name: r.name, phone: r.phone, notes: r.notes, status: r.status, createdAt: r.created_at, cancelledBy: r.cancelled_by || null, cancelReason: r.cancel_reason || '',
  paymentStatus: r.payment_status || null, holdExpiresAt: r.status === 'pending_payment' ? (r.hold_expires_at || null) : null, payUrl: r.status === 'pending_payment' ? pay.checkoutPage(r.id) : undefined,
  payMethod: r.pay_method || null, manualStatus: r.manual_status || null, refundAmount: r.refund_amount || 0, refundStatus: r.refund_status || 'none', cancelReason: r.cancel_reason || '' });
const BOOKING_SQL = 'SELECT b.*, s.name AS stadium_name, (SELECT p.status FROM payments p WHERE p.booking_id=b.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS payment_status, (SELECT m.status FROM manual_payments m WHERE m.booking_id=b.id) AS manual_status FROM bookings b JOIN stadiums s ON s.id=b.stadium_id';

/* ---------- نقاط الثقة ----------
   سجل دائم (trust_events) يمنح النقاط لحظة تأكيد الحجز، فلا يضيع ما كسبه اللاعب إذا ألغى صاحب الملعب الحجز لاحقًا.
   +6 لكل حجز مؤكد بدون دفع، +10 لكل حجز أكّده صاحب الملعب بعد استلام الدفع، +4 إضافية لكل حجز مؤكد انتهى موعده،
   و-8 إذا ألغى اللاعب حجزًا كان مؤكدًا. البداية 50 والسقف 100. الحجز «بانتظار الدفع» لا يمنح شيئًا.
   syncTrust يزامن السجل مع الحجوزات الحالية (يعمل مرة واحدة لكل حجز، وINSERT OR IGNORE يمنع التكرار)،
   فيشمل أيضًا الحجوزات القديمة الموجودة في قاعدة البيانات قبل إضافة الميزة. */
const TRUST = { base: 50, paid: 10, free: 6, kept: 4, cancel: 8, max: 100 };
const TRUST_LEVELS = [[95, 'ثقة ممتازة'], [85, 'ثقة عالية'], [70, 'ثقة جيدة'], [50, 'ثقة متوسطة'], [0, 'ثقة منخفضة']];
const TRUST_BOOKING_SQL = `SELECT b.id, b.status, b.cancelled_by, b.date, b.hour,
    (SELECT m.status FROM manual_payments m WHERE m.booking_id=b.id) AS manual_status,
    (SELECT p.status FROM payments p WHERE p.booking_id=b.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS payment_status
  FROM bookings b WHERE b.user_id=?`;

function syncTrust(userId) {
  const add = db.prepare('INSERT OR IGNORE INTO trust_events(user_id,booking_id,kind,delta,created_at) VALUES(?,?,?,?,?)');
  for (const r of db.prepare(TRUST_BOOKING_SQL).all(userId)) {
    if (r.status === 'confirmed') {
      const paid = r.manual_status === 'paid' || r.payment_status === 'paid';
      add.run(userId, r.id, paid ? 'confirm_paid' : 'confirm_free', paid ? TRUST.paid : TRUST.free, now());
    } else if (r.status === 'cancelled' && r.cancelled_by === 'user' && db.prepare("SELECT 1 FROM trust_events WHERE booking_id=? AND kind IN('confirm_paid','confirm_free')").get(r.id)) {
      add.run(userId, r.id, 'cancel', -TRUST.cancel, now());   // إلغاء اللاعب لحجز كان مؤكدًا فقط
    }
  }
}

function trustOf(userId) {
  syncTrust(userId);
  const sum = db.prepare('SELECT COALESCE(SUM(delta),0) AS s FROM trust_events WHERE user_id=?').get(userId).s;
  const t = cairoNow().wall, confirmed = db.prepare("SELECT date, hour FROM bookings WHERE user_id=? AND status='confirmed'").all(userId);
  const kept = confirmed.filter(b => wall(b.date, b.hour) < t).length;   // موعد مضى والحجز ما زال مؤكدًا
  const score = Math.max(0, Math.min(TRUST.max, TRUST.base + sum + kept * TRUST.kept));
  const counts = { paid: 0, free: 0, kept, cancelled: 0 };
  for (const e of db.prepare('SELECT kind, COUNT(*) AS c FROM trust_events WHERE user_id=? GROUP BY kind').all(userId)) {
    if (e.kind === 'confirm_paid') counts.paid = e.c; else if (e.kind === 'confirm_free') counts.free = e.c; else if (e.kind === 'cancel') counts.cancelled = e.c;
  }
  return { score, max: TRUST.max, level: TRUST_LEVELS.find(([min]) => score >= min)[1], counts };
}

function trustScores(ids) {
  const uniq = [...new Set((ids || []).filter(x => Number.isInteger(x)))];
  const out = {};
  for (const id of uniq) out[id] = trustOf(id);
  return out;
}

/* ---------- تنظيف وتحقق من بيانات الملعب (يستخدمها المالك) ---------- */
function cleanStadium(b, partial) {
  const o = {};
  const has = k => b[k] !== undefined;
  if (!partial || has('name')) { if (!text(b.name, 3, 80)) throw bad('اسم الملعب من 3 إلى 80 حرفًا', 'name'); o.name = b.name.trim(); }
  if (!partial || has('address')) { if (!text(b.address, 3, 120)) throw bad('أدخل عنوان الملعب (3 إلى 120 حرفًا)', 'address'); o.location = o.location_ar = b.address.trim(); }
  if (has('type')) { if (!TYPES[b.type]) throw bad('نوع الملعب غير صحيح', 'type'); o.type = b.type; o.type_label = TYPES[b.type][0]; o.players = TYPES[b.type][1]; }
  if (has('price')) { if (!Number.isInteger(b.price) || b.price < 1 || b.price > 100000) throw bad('أدخل سعرًا صحيحًا للساعة', 'price'); o.price = b.price; }
  if (has('open') || has('close')) {
    if (!Number.isInteger(b.open) || !Number.isInteger(b.close) || b.open < 0 || b.close > 24 || b.open >= b.close) throw bad('مواعيد العمل غير صحيحة (وقت الفتح يسبق وقت الإغلاق)', 'open');
    o.open = b.open; o.close = b.close;
  }
  if (has('surface')) { if (typeof b.surface !== 'string' || b.surface.length > 40) throw bad('نوع الأرض طويل جدًا', 'surface'); o.surface = b.surface.trim(); }
  if (has('size')) { if (typeof b.size !== 'string' || b.size.length > 40) throw bad('المساحة طويلة جدًا', 'size'); o.size = b.size.trim(); }
  if (has('desc')) { if (typeof b.desc !== 'string' || b.desc.length > 600) throw bad('الوصف طويل جدًا (600 حرف كحد أقصى)', 'desc'); o.description = b.desc.trim(); }
  if (has('features')) {
    if (!Array.isArray(b.features) || b.features.length > 10 || b.features.some(f => !text(f, 1, 30))) throw bad('المميزات: حتى 10 عناصر، كل عنصر حتى 30 حرفًا', 'features');
    o.features = JSON.stringify(b.features.map(f => f.trim()));
  }
  if (has('lat') || has('lng')) {   // موقع اختياري: إمّا الاثنان معًا أو لا شيء
    const blank = v => v === null || v === '' || v === undefined;
    if (blank(b.lat) && blank(b.lng)) { o.lat = null; o.lng = null; }
    else {
      const la = typeof b.lat === 'string' ? Number(b.lat.trim()) : b.lat, ln = typeof b.lng === 'string' ? Number(b.lng.trim()) : b.lng;
      if (blank(b.lat) || blank(b.lng) || typeof la !== 'number' || typeof ln !== 'number' || !Number.isFinite(la) || !Number.isFinite(ln)) throw bad('أدخل خط العرض وخط الطول معًا كأرقام', 'lat');
      if (la < -90 || la > 90) throw bad('خط العرض يجب أن يكون بين -90 و 90', 'lat');
      if (ln < -180 || ln > 180) throw bad('خط الطول يجب أن يكون بين -180 و 180', 'lng');
      o.lat = Math.round(la * 1e6) / 1e6; o.lng = Math.round(ln * 1e6) / 1e6;
    }
  }
  if (has('bookable')) o.bookable = b.bookable ? 1 : 0;
  if (has('published')) o.published = b.published ? 1 : 0;
  return o;
}
function updateStadium(id, o, ownerId) {
  const keys = Object.keys(o); if (!keys.length) return 0;
  const sql = 'UPDATE stadiums SET ' + keys.map(k => k + '=?').join(',') + ',updated_at=? WHERE id=?' + (ownerId != null ? ' AND owner_id=?' : '');
  const args = keys.map(k => o[k]).concat([now(), id]); if (ownerId != null) args.push(ownerId);
  return db.prepare(sql).run(...args).changes;
}
const blocksOf = sid => db.prepare('SELECT * FROM stadium_blocks WHERE stadium_id=? AND date>=? ORDER BY date, hour_from').all(sid, cairoNow().date).map(r => ({ id: r.id, date: r.date, from: r.hour_from, to: r.hour_to, reason: r.reason }));
function dropImage(sid, pth, ownerId) {
  const s = ownerId != null ? db.prepare('SELECT * FROM stadiums WHERE id=? AND owner_id=?').get(sid, ownerId) : db.prepare('SELECT * FROM stadiums WHERE id=?').get(sid);
  if (!s) throw new HttpError(404, 'الملعب غير موجود');
  const imgs = JSON.parse(s.images), i = imgs.indexOf(pth); if (i < 0) throw new HttpError(404, 'الصورة غير موجودة');
  imgs.splice(i, 1); db.prepare('UPDATE stadiums SET images=?, updated_at=? WHERE id=?').run(JSON.stringify(imgs), now(), s.id);
  if (/^uploads\/[a-f0-9]+\.(jpg|png|webp)$/.test(pth)) fs.rmSync(path.join(UPLOADS, path.basename(pth)), { force: true });
  return ownerOut(db.prepare('SELECT * FROM stadiums WHERE id=?').get(s.id));
}
const ownerOut = r => Object.assign(stadiumOut(r), manual.cfgOut(r));   // ما يراه المالك/المسؤول فقط (يتضمن أرقام الدفع)
const newStadiumId = () => 's' + crypto.randomBytes(5).toString('hex');

/* ---------- رمز التحقق الخاص بكل حجز ----------
   ستة أحرف بلا حروف/أرقام متشابهة (بدون 0 و1 وO وI) ليقرأها صاحب الملعب ويكتبها بسهولة إن لم يعمل المسح. */
const CODE_ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const genVerifyCode = () => { let s = ''; for (let i = 0; i < 6; i++) s += CODE_ALPHA[crypto.randomInt(CODE_ALPHA.length)]; return s; };
function newVerifyCode() {
  for (let i = 0; i < 30; i++) { const c = genVerifyCode(); if (!db.prepare('SELECT 1 FROM bookings WHERE verify_code=?').get(c)) return c; }
  throw new Error('تعذّر توليد رمز تحقق فريد');
}

/* ---------- أكواد أصحاب الملاعب ---------- */
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function genCode() { let s = ''; for (let i = 0; i < 12; i++) s += ALPHA[crypto.randomInt(ALPHA.length)]; return { plain: 'OWN-' + s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8), hash: sha('OWN' + s), hint: s.slice(8) }; }
function createCode(adminId, label, days, replaces) {
  const c = genCode(), t = now();
  const id = Number(db.prepare('INSERT INTO owner_codes(code_hash,hint,label,status,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(c.hash, c.hint, label, 'active', t + days * 86400000, adminId, t).lastInsertRowid);
  if (replaces) db.prepare('UPDATE owner_codes SET replaced_by=? WHERE id=?').run(id, replaces);
  return { id, code: c.plain, expiresAt: t + days * 86400000 };
}
const codeState = r => r.status === 'active' && r.expires_at <= now() ? 'expired' : r.status;

/* ---------- الدفع (Paymob) — مفعّل فقط عند PAYMENTS_ENABLED=1 ---------- */
let manual, finance;
const paymob = require('./paymob')(process.env);   // عميل Paymob المشترك (الحجوزات والاشتراكات والاسترداد)
const hooks = {};                                  // خطّافات يملأها finance بعد إنشائه (server/finance.js)
function paymobGuard(bk) {   // Paymob لا يُستخدم إن أوقفه صاحب الملعب أو إن أُرسل تحويل يدوي لهذا الحجز؛ وعند اختياره يُلغى أي تحويل يدوي لم يُرسَل
  const st = db.prepare('SELECT paymob_on FROM stadiums WHERE id=?').get(bk.stadium_id);
  if (st && st.paymob_on === 0) throw new HttpError(409, 'الدفع بالبطاقة غير متاح لهذا الملعب');
  const mp = db.prepare('SELECT * FROM manual_payments WHERE booking_id=?').get(bk.id);
  if (mp && mp.status === 'submitted') throw new HttpError(409, 'أُرسل تحويل يدوي لهذا الحجز وهو بانتظار تأكيد المالك');
  if (mp && mp.status === 'awaiting') db.prepare("UPDATE manual_payments SET status='cancelled', updated_at=? WHERE id=?").run(now(), mp.id);
  db.prepare("UPDATE bookings SET pay_method='paymob' WHERE id=?").run(bk.id);
}
const pay = require('./payments')({ db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut, checkoutGuard: paymobGuard, paymob, hooks });
manual = require('./manual')({ db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut, pay, DATA, hooks });
/* النظام المالي: الاشتراكات، العمولات، السجل المالي، الاسترداد، والتسويات. */
finance = require('./finance')({ db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut, pay, manual, paymob, mail, DATA, PORT });
hooks.confirmed = id => { try { finance.onBookingConfirmed(id); } catch (e) { console.error('[المالية] تعذّر تسجيل دخل الحجز ' + id + ': ' + e.message); } };
hooks.onUnmatchedTx = obj => finance.onGatewayTransaction(obj);
hooks.manualRefunded = (id, u) => finance.markRefundObligation(id, u);

/* ---------- رموز التحقق: تأكيد البريد، استعادة كلمة المرور، ورمز الهاتف ----------
   نخزّن تجزئة الرمز فقط (SHA-256) مثل جلسات الدخول، ولكل نوع رمز واحد صالح في الوقت نفسه. */
const TOKEN_MS = { verify: 24 * 3600 * 1000, reset: 30 * 60 * 1000, otp: 10 * 60 * 1000 };
const newToken = kind => kind === 'otp' ? String(crypto.randomInt(100000, 1000000)) : crypto.randomBytes(32).toString('base64url');
const tokenHash = (kind, plain) => sha(kind + ':' + plain);
/* ---------- كود تأكيد البريد (6 أرقام) ----------
   الواجهة الحالية: المستخدم يكتب كودًا من 6 أرقام. الرابط يبقى صالحًا كمسار احتياطي للحسابات والرسائل القديمة.
   الكود يُخزَّن مجزَّأً (SHA-256) مع صلاحية 10 دقائق وحد أقصى 5 محاولات، فلا يمكن استخراجه من قاعدة البيانات. */
const CODE_MS = 10 * 60000, CODE_MAX_TRIES = 5;
function issueVerifyCode(userId) {
  const code = String(crypto.randomInt(100000, 1000000)), token = crypto.randomBytes(32).toString('base64url'), t = now();
  db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND kind='verify' AND used_at IS NULL").run(userId);   // كود واحد صالح
  db.prepare('INSERT INTO auth_tokens(user_id,kind,via,token_hash,code_hash,attempts,expires_at,code_expires_at,created_at) VALUES(?,?,?,?,?,0,?,?,?)')
    .run(userId, 'verify', 'email', tokenHash('verify', token), sha('verify:code:' + code), t + TOKEN_MS.verify, t + CODE_MS, t);
  return { code, token, codeExpiresAt: t + CODE_MS };
}
function issueToken(userId, kind, via) {
  const plain = newToken(kind), exp = now() + TOKEN_MS[kind];
  db.prepare('DELETE FROM auth_tokens WHERE user_id=? AND kind=? AND used_at IS NULL').run(userId, kind);   // رمز واحد صالح لكل نوع
  db.prepare('INSERT INTO auth_tokens(user_id,kind,via,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)').run(userId, kind, via || null, tokenHash(kind, plain), exp, now());
  return { token: plain, expiresAt: exp };
}
function findToken(plain, kind) {   // صالح = غير مستخدم ولم ينتهِ
  if (!plain || typeof plain !== 'string' || plain.length > 200) return null;
  return db.prepare('SELECT * FROM auth_tokens WHERE token_hash=? AND kind=? AND used_at IS NULL AND expires_at>?').get(tokenHash(kind, plain), kind, now()) || null;
}
const useToken = id => db.prepare('UPDATE auth_tokens SET used_at=? WHERE id=? AND used_at IS NULL').run(now(), id).changes === 1;
const phoneKey = v => { let d = String(v || '').replace(/\D/g, ''); if (d.startsWith('0020')) d = d.slice(4); if (d.startsWith('20') && d.length === 12) d = '0' + d.slice(2); if (d.length === 10 && d.startsWith('1')) d = '0' + d; return d; };
const findByPhone = v => { const k = phoneKey(v); return db.prepare("SELECT id,name,email,phone,email_verified FROM users WHERE phone<>'' AND status='active'").all().find(u => phoneKey(u.phone) === k) || null; };
function baseUrl(req) {   // رابط الموقع كما يراه العميل (لروابط البريد)
  const env = (process.env.APP_URL || '').trim().replace(/\/+$/, ''), dom = (process.env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  if (env && !/localhost|127\.0\.0\.1/.test(env)) return env;
  if (dom) return 'https://' + dom;
  if (env) return env;
  const host = req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT);
  return ((TRUST_PROXY && req.headers['x-forwarded-proto']) || 'http') + '://' + host;
}
function sendVerifyEmail(u, req) {
  const { token, code } = issueVerifyCode(u.id), link = baseUrl(req) + '/verify-email/' + token;
  return mail.send(Object.assign({ to: u.email }, mail.templates.verifyCode({ name: u.name, code, link, minutes: CODE_MS / 60000 })));
}
function sendResetEmail(u, req) {
  const { token } = issueToken(u.id, 'reset', 'email'), link = baseUrl(req) + '/reset/' + token;
  return mail.send(Object.assign({ to: u.email }, mail.templates.reset({ name: u.name, link, minutes: TOKEN_MS.reset / 60000 })));
}
const fire = (p, what) => Promise.resolve(p).catch(e => console.error('[' + what + '] ' + (e && e.message || e)));

/* ---------- المسارات ---------- */
async function api(req, res, url) {
  const m = req.method, p = url.pathname, user = sessionUser(req), ip = ipOf(req);
  manual.expireHolds(); pay.expireStale();   // تحرير مواعيد الحجوزات التي انتهت مهلة دفعها
  if (m !== 'GET' && p !== '/api/payments/paymob/webhook') {   // حماية CSRF: Origin مطابق + JSON فقط (والكوكي SameSite=Lax) — الـ webhook محمي بتوقيع HMAC بدل ذلك
    const o = req.headers.origin; if (o) { let h; try { h = new URL(o).host; } catch (e) { h = ''; } if (h !== req.headers.host) throw new HttpError(403, 'طلب غير مسموح'); }
  }
  let mm;
  /* النظام المالي: طلبات الاسترداد، سجل المدفوعات، واشتراكات أصحاب الملاعب (قبل مسارات الدفع العامة) */
  if (p.startsWith('/api/refunds') || p.startsWith('/api/subscriptions') || p === '/api/payments/history') { if (await finance.route(req, res, url, user)) return; }
  if (p.startsWith('/api/payments/')) { if (await manual.route(req, res, url, user)) return; return pay.route(req, res, url, user); }
  /* عام */
  if (m === 'GET' && p === '/api/me') return send(res, 200, { user: user ? Object.assign(pubUser(user), { trust: trustScores([user.id])[user.id] }) : null });
  if (m === 'GET' && p === '/api/stadiums') return send(res, 200, { stadiums: db.prepare('SELECT * FROM stadiums WHERE ' + pub() + ' ORDER BY created_at, name').all().map(stadiumOut) });
  if (m === 'GET' && p === '/api/slots') {
    const today = cairoNow().date;
    const out = db.prepare('SELECT bs.stadium_id s, bs.date d, bs.hour h FROM booking_slots bs JOIN stadiums st ON st.id=bs.stadium_id WHERE ' + pub('st') + ' AND bs.date>=?').all(today).map(r => [r.s, r.d, r.h]);
    db.prepare('SELECT b.stadium_id s, b.date d, b.hour_from f, b.hour_to t FROM stadium_blocks b JOIN stadiums st ON st.id=b.stadium_id WHERE ' + pub('st') + ' AND b.date>=?').all(today)
      .forEach(b => { for (let h = b.f; h < b.t; h++) out.push([b.s, b.d, h]); });   // الفترات المغلقة من المالك تظهر كمواعيد غير متاحة
    return send(res, 200, { slots: out });
  }
  if (m === 'GET' && p === '/api/stats') {
    const c = q => db.prepare(q).get().c;
    return send(res, 200, { stadiums: c('SELECT COUNT(*) c FROM stadiums WHERE ' + pub()), bookings: c("SELECT COUNT(*) c FROM bookings WHERE status='confirmed'"), players: c("SELECT COUNT(*) c FROM users WHERE role='user'") });
  }
  /* التحقق من رمز الحجز (QR): عام بلا تسجيل دخول، ويعرض بيانات الموعد فقط بلا اسم أو هاتف.
     يفتحه صاحب الملعب بكاميرا الموبايل عند مسح رمز اللاعب. */
  if (m === 'GET' && (mm = p.match(/^\/api\/verify\/([A-Za-z0-9-]{4,20})$/))) {
    if (limited('verify:' + ip, 60, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    const key = mm[1].toUpperCase(), byRef = /^BK-[A-F0-9]{8}$/.test(key);
    const b = db.prepare('SELECT b.id, b.verify_code, b.date, b.hour, b.duration, b.price, b.status, s.name AS stadium_name, s.location, s.location_ar FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE ' + (byRef ? 'b.id=?' : 'b.verify_code=?')).get(key);
    if (!b) throw new HttpError(404, 'لا يوجد حجز بهذا الرمز');
    const n = cairoNow();
    return send(res, 200, { booking: { id: b.id, verifyCode: b.verify_code, date: b.date, hour: b.hour, duration: b.duration, price: b.price, status: b.status,
      stadiumName: b.stadium_name, location: b.location_ar || b.location, upcoming: b.status === 'confirmed' && wall(b.date, b.hour) > n.wall } });
  }
  if (m === 'POST' && p === '/api/contact') {
    if (limited('contact:' + ip, 5, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    const b = await readBody(req, 20000);
    if (!text(b.name, 3, 80)) throw bad(MSG.required, 'name'); if (!emailOk(b.email)) throw bad(MSG.email, 'email');
    if (!text(b.subject, 3, 120)) throw bad(MSG.required, 'subject'); if (!text(b.message, 10, 2000)) throw bad('الرسالة من 10 إلى 2000 حرف', 'message');
    db.prepare('INSERT INTO messages(name,email,subject,message,created_at) VALUES(?,?,?,?,?)').run(b.name.trim(), b.email.trim(), b.subject.trim(), b.message.trim(), now());
    return send(res, 201, { ok: true });
  }
  /* الحسابات */
  if (m === 'POST' && p === '/api/register') {
    if (limited('reg:' + ip, 20, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    const b = await readBody(req, 20000);   // الدور دائمًا "user" مهما أُرسل
    if (!text(b.name, 3, 80)) throw bad(MSG.required, 'name'); if (!emailOk(b.email)) throw bad(MSG.email, 'email');
    if (!phoneOk(b.phone)) throw bad(MSG.phone, 'phone'); if (!pwOk(b.password)) throw bad(MSG.password, 'password');
    const h = await hashPw(b.password), email = b.email.trim().toLowerCase();
    try {
      const id = Number(db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified) VALUES(?,?,?,'user',?,?,0)").run(b.name.trim(), email, b.phone.trim(), h, now()).lastInsertRowid);
      fire(sendVerifyEmail({ id, name: b.name.trim(), email }, req), 'تحقق البريد');   // رسالة الترحيب والتأكيد
      /* لا نفتح جلسة هنا: الحساب لازم يأكد بريده الأول (تأكيد البريد شرط للدخول) */
      return send(res, 201, { user: pubUser({ id, name: b.name.trim(), email, phone: b.phone.trim(), role: 'user', email_verified: 0 }), needsVerification: true,
        message: 'تم إنشاء الحساب. بعتنالك لينك تأكيد على بريدك — لازم تضغط عليه قبل ما تسجّل الدخول.' });
    } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'هذا البريد الإلكتروني مسجّل بالفعل', 'email'); throw e; }
  }
  if (m === 'POST' && p === '/api/login') {
    const b = await readBody(req, 5000), email = String(b.email || '').trim().toLowerCase();
    if (limited('login:' + ip, 30, 900000) || limited('loginE:' + email, 10, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد بضع دقائق');
    const u = typeof b.password === 'string' ? db.prepare('SELECT * FROM users WHERE email=?').get(email) : null;
    const okPw = await checkPw(String(b.password || ''), u ? u.pass_hash : DUMMY_HASH);
    if (!u || !okPw) throw new HttpError(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة');
    if (u.status !== 'active') throw new HttpError(403, 'تم إيقاف هذا الحساب، تواصل مع إدارة المنصة');
    /* تأكيد البريد شرط للدخول — لا تصل هذه الرسالة إلا بكلمة مرور صحيحة */
    if (!u.email_verified) throw new HttpError(403, 'لازم تأكد بريدك الأول. بعتنالك لينك تأكيد على بريدك الإلكتروني — اضغط عليه وبعدها سجّل الدخول. لو مش لاقيه، ابعت رسالة جديدة من هنا.', 'email', { needVerify: true, email: u.email });
    if (b.portal === 'owner' && u.role !== 'owner') throw new HttpError(403, 'هذا الحساب ليس حساب صاحب ملعب');
    return send(res, 200, { user: pubUser(u) }, { 'Set-Cookie': startSession(res, u.id) });
  }
  /* ---------- الدخول بحساب جوجل (ID token) ---------- */
  if (m === 'POST' && p === '/api/auth/google') {
    if (!google.configured()) throw new HttpError(503, 'الدخول بحساب جوجل غير مفعّل على هذا الموقع');
    if (limited('glogin:' + ip, 30, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد بضع دقائق');
    const b = await readBody(req, 8000);
    const v = await google.verify(b.credential);
    if (!v.ok) {
      console.error('[جوجل] رمز دخول مرفوض (' + v.error + ')' + (v.message ? ' — ' + v.message : ''));
      if (v.error === 'unverified') throw new HttpError(403, 'بريد حساب جوجل غير مؤكد، لا يمكن استخدامه للدخول');
      if (v.error === 'network') throw new HttpError(502, 'تعذّر الوصول إلى جوجل للتحقق من الحساب، حاول تاني');
      throw new HttpError(401, 'تعذّر التحقق من حساب جوجل، حاول تاني');
    }
    let u = db.prepare('SELECT * FROM users WHERE email=?').get(v.email), created = false;
    if (u) {
      if (u.status !== 'active') throw new HttpError(403, 'تم إيقاف هذا الحساب، تواصل مع إدارة المنصة');
      /* حسابات المسؤول وأصحاب الملاعب لا يدخلها جوجل إلا لو بريدها مؤكد أصلًا */
      if ((u.role === 'admin' || u.role === 'owner') && !u.email_verified)
        throw new HttpError(403, 'هذا الحساب مهم ولسه بريده غير مؤكد. سجّل بكلمة المرور الأول، وبعدين تقدر تدخل بجوجل.');
      if (!u.email_verified) db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(u.id);
    } else {
      /* حساب لاعب جديد: كلمة مرور عشوائية غير قابلة للاستخدام، والبريد مؤكد لأن جوجل أكده */
      const h = await hashPw(crypto.randomBytes(32).toString('hex'));
      const id = Number(db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified) VALUES(?,?,'','user',?,?,1)")
        .run(v.name || v.email.split('@')[0], v.email, h, now()).lastInsertRowid);
      u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
      created = true;
    }
    return send(res, 200, { user: pubUser(u), created }, { 'Set-Cookie': startSession(res, u.id) });
  }
  if (m === 'POST' && p === '/api/logout') {
    const t = cookies(req).sid; if (t) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(t));
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
  }
  /* ---------- تأكيد البريد الإلكتروني ---------- */
  if (m === 'GET' && p === '/api/auth/config') return send(res, 200, { email: mail.configured(), sms: sms.configured(), google: google.configured(), googleClientId: google.configured() ? google.clientId() : '' });
  if (m === 'POST' && p === '/api/auth/verify-email') {
    if (limited('vmail:' + ip, 30, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    const b = await readBody(req, 2000);
    /* (1) الكود المرسل بالبريد — هو الواجهة الحالية */
    if (b.code !== undefined || (b.email && !b.token)) {
      const email = String(b.email || '').trim().toLowerCase(), code = String(b.code || '').replace(/\D/g, '');
      if (!emailOk(email)) throw bad(MSG.email, 'email');
      if (!/^\d{6}$/.test(code)) throw bad('أدخل الكود المكوّن من 6 أرقام المرسل إلى بريدك', 'code');
      if (limited('vcode:' + email, 20, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      const u = db.prepare('SELECT id,name,email,phone,role,email_verified,status FROM users WHERE email=?').get(email);
      const generic = new HttpError(400, 'الكود غير صحيح أو انتهت صلاحيته. اطلب كودًا جديدًا.');
      if (!u) { await checkPw('x', DUMMY_HASH); throw generic; }   // لا نكشف وجود الحساب من عدمه
      if (u.email_verified) return send(res, 200, { ok: true, verified: true, loggedIn: false, user: pubUser(u) });
      const row = db.prepare("SELECT * FROM auth_tokens WHERE user_id=? AND kind='verify' AND used_at IS NULL ORDER BY id DESC LIMIT 1").get(u.id);
      if (!row || !row.code_hash) throw generic;
      if (row.attempts >= CODE_MAX_TRIES) throw new HttpError(429, 'تجاوزت عدد المحاولات المسموح بها لهذا الكود. اطلب كودًا جديدًا.');
      if (!row.code_expires_at || row.code_expires_at <= now()) throw new HttpError(400, 'انتهت صلاحية الكود (10 دقائق). اطلب كودًا جديدًا.');
      const given = sha('verify:code:' + code);
      if (given.length !== String(row.code_hash).length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash))) {
        db.prepare('UPDATE auth_tokens SET attempts=attempts+1 WHERE id=?').run(row.id);
        throw generic;
      }
      if (!useToken(row.id)) throw new HttpError(400, 'تم استخدام هذا الكود بالفعل.');
      db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(u.id);
      const fresh = db.prepare('SELECT id,name,email,phone,role,email_verified,status FROM users WHERE id=?').get(u.id);
      const active = fresh.status === 'active';
      return send(res, 200, { ok: true, verified: true, loggedIn: active, user: pubUser(fresh) }, active ? { 'Set-Cookie': startSession(res, u.id) } : {});
    }
    /* (2) رابط التأكيد — يبقى يعمل (رسائل وحسابات قديمة) */
    const row = findToken(b.token, 'verify');
    if (!row) throw new HttpError(400, 'رابط التأكيد غير صالح أو انتهت صلاحيته. اطلب رسالة جديدة من صفحة حسابك.');
    if (!useToken(row.id)) throw new HttpError(400, 'تم استخدام رابط التأكيد بالفعل.');
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(row.user_id);
    const u = db.prepare('SELECT id,name,email,phone,role,email_verified,status FROM users WHERE id=?').get(row.user_id);
    const active = !!(u && u.status === 'active');
    return send(res, 200, { ok: true, loggedIn: active, user: u ? pubUser(u) : null }, active ? { 'Set-Cookie': startSession(res, u.id) } : {});
  }
  if (m === 'POST' && p === '/api/auth/verify-email/resend') {
    let row;
    if (user) {   // من داخل حسابه (شريط «البريد غير مؤكد»)
      if (limited('vresend:' + user.id, 5, 3600000)) throw new HttpError(429, 'محاولات كثيرة، جرّب بعد قليل');
      if (limited('vresend60u:' + user.id, 1, 60000)) throw new HttpError(429, 'انتظر 60 ثانية قبل طلب كود جديد');
      if (limited('vresendDayU:' + user.id, 5, 86400000)) throw new HttpError(429, 'طلبت أكوادًا كثيرة لهذا الحساب اليوم. جرّب غدًا');
      row = db.prepare('SELECT id,name,email,email_verified FROM users WHERE id=?').get(user.id);
    } else {      // من صفحة الدخول: كلمة المرور الصحيحة مطلوبة، فلا تُكشف الحسابات
      const b = await readBody(req, 5000), email = String(b.email || '').trim().toLowerCase();
      if (limited('vresendIp:' + ip, 10, 900000) || limited('vresendE:' + email, 5, 900000)) throw new HttpError(429, 'محاولات كثيرة، جرّب بعد قليل');
      const u = typeof b.password === 'string' && email ? db.prepare('SELECT id,name,email,email_verified,pass_hash,status FROM users WHERE email=?').get(email) : null;
      const okPw = await checkPw(String(b.password || ''), u ? u.pass_hash : DUMMY_HASH);
      if (!u || !okPw) throw new HttpError(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة');
      /* حد إعادة الإرسال بعد التحقق من كلمة المرور: لا يُكشف الحساب ولا يُرسَل شيء بلا كلمة مرور صحيحة */
      if (limited('vresend60:' + email, 1, 60000)) throw new HttpError(429, 'انتظر 60 ثانية قبل طلب كود جديد');
      if (limited('vresendDay:' + email, 5, 86400000)) throw new HttpError(429, 'طلبت أكوادًا كثيرة لهذا البريد اليوم. جرّب غدًا');
      if (u.status !== 'active') throw new HttpError(403, 'تم إيقاف هذا الحساب، تواصل مع إدارة المنصة');
      row = u;
    }
    if (!row) throw new HttpError(401, 'يجب تسجيل الدخول أولًا');
    if (row.email_verified) return send(res, 200, { ok: true, verified: true });
    const out = await sendVerifyEmail(row, req);
    return send(res, 200, { ok: true, verified: false, codeSent: !out.skipped, sent: !out.skipped, email: row.email, minutes: CODE_MS / 60000 });
  }

  /* ---------- استعادة كلمة المرور (بريد أو موبايل) — الرد دائمًا محايد ---------- */
  if (m === 'POST' && p === '/api/auth/forgot') {
    if (limited('forgot:' + ip, 20, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد قليل');
    const b = await readBody(req, 2000), id = String(b.id || b.email || b.phone || '').trim();
    if (!id) throw bad('اكتب بريدك الإلكتروني أو رقم موبايلك', 'id');
    if (limited('forgotId:' + id.toLowerCase(), 5, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد قليل');
    const byMail = emailOk(id), byPhone = phoneOk(id);
    if (!byMail && !byPhone) throw bad('اكتب بريدًا إلكترونيًا صحيحًا أو رقم موبايل مصري', 'id');
    const u = byMail ? db.prepare("SELECT id,name,email,phone,email_verified FROM users WHERE email=? AND status='active'").get(id.toLowerCase()) : findByPhone(id);
    if (u) {
      if (byMail) fire(sendResetEmail(u, req), 'استعادة كلمة المرور');
      else if (sms.configured()) {
        const { token } = issueToken(u.id, 'otp', 'sms');
        fire(sms.send({ to: u.phone, text: 'كود استعادة كلمة المرور في 3ALM ELSHABAB: ' + token + '\nصالح 10 دقائق. لو مش أنت اللي طلبت، تجاهل الرسالة.' }), 'SMS');
      }
    }
    return send(res, 200, { ok: true, message: 'لو كان هذا الحساب مسجلًا عندنا، بعتنالك خطوات استعادة كلمة المرور. راجع بريدك الإلكتروني، أو رسائل الموبايل لو كنت كتبت رقمك.' });
  }
  if (m === 'POST' && p === '/api/auth/otp') {
    if (limited('otp:' + ip, 12, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد قليل');
    const b = await readBody(req, 2000), code = String(b.code || '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(code)) throw bad('أدخل الكود المرسل في رسالة الموبايل (6 أرقام)', 'code');
    if (!phoneOk(String(b.phone || ''))) throw bad(MSG.phone, 'phone');
    const u = findByPhone(b.phone);
    const row = u && db.prepare("SELECT * FROM auth_tokens WHERE user_id=? AND kind='otp' AND used_at IS NULL AND expires_at>?").get(u.id, now());
    const same = row && crypto.timingSafeEqual(Buffer.from(row.token_hash), Buffer.from(tokenHash('otp', code)));
    if (!same) throw new HttpError(400, 'الكود غير صحيح أو انتهت صلاحيته', 'code');
    useToken(row.id);
    return send(res, 200, { resetToken: issueToken(u.id, 'reset', 'sms').token });
  }
  if (m === 'GET' && (mm = p.match(/^\/api\/auth\/reset\/([A-Za-z0-9_-]{20,90})$/))) {
    const row = findToken(mm[1], 'reset');
    return send(res, 200, { valid: !!row, minutes: row ? Math.ceil((row.expires_at - now()) / 60000) : 0 });
  }
  if (m === 'POST' && p === '/api/auth/reset') {
    if (limited('reset:' + ip, 15, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد قليل');
    const b = await readBody(req, 5000);
    if (!pwOk(b.password)) throw bad(MSG.password, 'password');
    const row = findToken(String(b.token || ''), 'reset');
    if (!row) throw new HttpError(400, 'رابط استعادة كلمة المرور غير صالح أو انتهى. اطلب رابطًا جديدًا.');
    const h = await hashPw(b.password);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!useToken(row.id)) throw new HttpError(400, 'تم استخدام هذا الرابط بالفعل.');
      db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(h, row.user_id);
      if (row.via === 'email') db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(row.user_id);   // فتح رابط من البريد يثبت ملكية البريد
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);   // كل الأجهزة تخرج، ثم يدخل بكلمة المرور الجديدة
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* لا شيء */ } throw e; }
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/api/me') {
    needRole(user, 'user', 'owner', 'admin'); const b = await readBody(req, 5000);
    if (!text(b.name, 3, 80)) throw bad(MSG.required, 'name'); if (!phoneOk(b.phone)) throw bad(MSG.phone, 'phone');
    db.prepare('UPDATE users SET name=?, phone=? WHERE id=?').run(b.name.trim(), b.phone.trim(), user.id);   // لا يمكن تغيير الدور من هنا
    return send(res, 200, { user: pubUser(Object.assign({}, user, { name: b.name.trim(), phone: b.phone.trim() })) });
  }
  if (m === 'POST' && p === '/api/me/password') {
    needRole(user, 'user', 'owner', 'admin'); const b = await readBody(req, 5000);
    if (limited('pw:' + user.id, 10, 900000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    if (!pwOk(b.password)) throw bad(MSG.password, 'password');
    const u = db.prepare('SELECT pass_hash FROM users WHERE id=?').get(user.id);
    if (!(await checkPw(String(b.old || ''), u.pass_hash))) throw new HttpError(400, 'كلمة المرور الحالية غير صحيحة', 'old');
    db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(await hashPw(b.password), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(user.id, sha(cookies(req).sid));
    return send(res, 200, { ok: true });
  }
  /* تسجيل صاحب ملعب بكود تفعيل — كل الفحوصات هنا على الخادم */
  if (m === 'POST' && p === '/api/owner/register') {
    if (limited('own:' + ip, +process.env.OWNER_REG_LIMIT || 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول بعد ساعة');
    const b = await readBody(req, 20000);
    if (!text(b.name, 3, 80)) throw bad(MSG.required, 'name'); if (!phoneOk(b.phone)) throw bad(MSG.phone, 'phone'); if (!emailOk(b.email)) throw bad(MSG.email, 'email');
    if (!pwOk(b.password)) throw bad(MSG.password, 'password');
    let st; try { st = cleanStadium({ name: b.stadiumName, address: b.address }); } catch (e) { if (e.field === 'name') e.field = 'stadiumName'; throw e; }
    const code = normCode(b.code);
    if (code.length !== 15 || !code.startsWith('OWN')) throw bad(code ? 'كود التفعيل غير صحيح' : 'كود التفعيل مطلوب', 'code');
    const h = await hashPw(b.password), email = b.email.trim().toLowerCase();
    let out;
    db.exec('BEGIN IMMEDIATE');
    try {
      const c = db.prepare('SELECT * FROM owner_codes WHERE code_hash=?').get(sha(code));
      if (!c) throw new HttpError(400, 'كود التفعيل غير صحيح', 'code');
      if (c.status === 'used') throw new HttpError(400, 'هذا الكود مستخدم بالفعل', 'code');
      if (c.status === 'revoked') throw new HttpError(400, 'تم إلغاء هذا الكود، تواصل مع إدارة المنصة', 'code');
      if (c.expires_at <= now()) throw new HttpError(400, 'انتهت صلاحية هذا الكود، تواصل مع إدارة المنصة', 'code');
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'هذا البريد الإلكتروني مسجّل بالفعل', 'email');
      const uid = Number(db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES(?,?,?,'owner',?,?)").run(b.name.trim(), email, b.phone.trim(), h, now()).lastInsertRowid);
      const claim = db.prepare("UPDATE owner_codes SET status='used', used_by=?, used_at=? WHERE id=? AND status='active' AND expires_at>?").run(uid, now(), c.id, now());
      if (claim.changes !== 1) throw new HttpError(400, 'هذا الكود مستخدم بالفعل', 'code');   // ضمان عدم الاستخدام المزدوج
      const sid = newStadiumId(), d = TYPES['11'];
      db.prepare('INSERT INTO stadiums(id,owner_id,name,location,location_ar,type,type_label,players,price,rating,features,images,bookable,published,open,close,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,0,0,8,24,?,?)')
        .run(sid, uid, st.name, st.location, st.location_ar, '11', d[0], d[1], 100, '[]', '[]', now(), now());
      db.exec('COMMIT');
      out = { id: uid, name: b.name.trim(), email, phone: b.phone.trim(), role: 'owner' };
    } catch (e) { db.exec('ROLLBACK'); if (e instanceof HttpError) throw e; if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'هذا البريد الإلكتروني مسجّل بالفعل', 'email'); throw e; }
    return send(res, 201, { user: pubUser(out) }, { 'Set-Cookie': startSession(res, out.id) });
  }
  /* الحجوزات */
  if (m === 'GET' && p === '/api/bookings/mine') { needRole(user, 'user', 'owner', 'admin'); return send(res, 200, { bookings: db.prepare(BOOKING_SQL + ' WHERE b.user_id=? ORDER BY b.date DESC, b.hour DESC').all(user.id).map(bookingOut) }); }
  if (m === 'POST' && p === '/api/bookings') {
    needRole(user, 'user', 'owner', 'admin'); const b = await readBody(req, 5000);
    if (limited('book:' + user.id, 30, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    const s = typeof b.stadiumId === 'string' ? db.prepare('SELECT * FROM stadiums WHERE id=? AND ' + pub()).get(b.stadiumId) : null;
    if (!s) throw bad('الملعب غير موجود'); if (!s.bookable) throw bad('هذا الملعب غير متاح للحجز حاليًا');
    if (!validDate(b.date)) throw bad('اختر التاريخ', 'date');
    if (!Number.isInteger(b.hour) || !Number.isInteger(b.duration) || b.duration < 1 || b.duration > MAX_DURATION) throw bad('بيانات الموعد غير صحيحة');
    if (b.hour < s.open || b.hour + b.duration > s.close) throw bad('الموعد خارج ساعات عمل الملعب');
    const n = cairoNow(); if (wall(b.date, b.hour) <= n.wall) throw bad('لا يمكن حجز موعد في الماضي');
    if (Date.parse(b.date + 'T00:00:00Z') - Date.parse(n.date + 'T00:00:00Z') > MAX_DAYS * 86400000) throw bad('لا يمكن الحجز لأكثر من ' + MAX_DAYS + ' يومًا قادمة');
    if (!text(b.name, 3, 80)) throw bad(MSG.required, 'name'); if (!phoneOk(b.phone)) throw bad(MSG.phone, 'phone');
    if (b.notes != null && (typeof b.notes !== 'string' || b.notes.length > 300)) throw bad('الملاحظات طويلة جدًا', 'notes');
    const id = 'BK-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT 1 FROM stadium_blocks WHERE stadium_id=? AND date=? AND hour_from<? AND hour_to>?').get(s.id, b.date, b.hour + b.duration, b.hour)) throw new HttpError(409, 'هذا الموعد غير متاح حاليًا (مغلق من صاحب الملعب)');
      db.prepare('INSERT INTO bookings(id,verify_code,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at,hold_expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, newVerifyCode(), user.id, s.id, b.date, b.hour, b.duration, s.price * b.duration, b.name.trim(), b.phone.trim(), (b.notes || '').trim(), manual.payRequired(s) ? 'pending_payment' : 'confirmed', now(), manual.payRequired(s) ? manual.initialHold(b.date, b.hour) : null);   // مع الدفع: الموعد محجوز مؤقتًا ولا يُؤكَّد إلا بعد تحقق الدفع
      const ins = db.prepare('INSERT INTO booking_slots(stadium_id,date,hour,booking_id) VALUES(?,?,?,?)');
      for (let k = 0; k < b.duration; k++) ins.run(s.id, b.date, b.hour + k, id);   // المفتاح الأساسي يمنع الحجز المكرر
      finance.snapshotBooking(id);   // لقطة الخطة والعمولة لحظة الحجز: تغيير خطة المالك لاحقًا لا يمسّ هذا الحجز
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); if (/UNIQUE|PRIMARY/.test(e.message)) throw new HttpError(409, 'عذرًا، تم حجز هذا الموعد للتو. اختر موعدًا آخر'); throw e; }
    return send(res, 201, { booking: bookingOut(db.prepare(BOOKING_SQL + ' WHERE b.id=?').get(id)) });
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/bookings\/(BK-[A-F0-9]+)\/cancel$/))) {
    needRole(user, 'user', 'owner', 'admin');
    const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(mm[1]);
    if (!b || (user.role !== 'admin' && b.user_id !== user.id)) throw new HttpError(404, 'الحجز غير موجود');
    if (b.status === 'pending_payment') { pay.cancelUnpaid(user, b.id); manual.onCancelUnpaid(b.id); return send(res, 200, { ok: true }); }   // حجز غير مدفوع: يُلغى مباشرة ويُحرَّر الموعد
    if (b.status !== 'confirmed') throw bad('الحجز ملغي بالفعل');
    const n = cairoNow(), start = wall(b.date, b.hour);
    if (start <= n.wall) throw bad('انتهى موعد الحجز');
    if (user.role !== 'admin' && start - n.wall < CANCEL_HOURS * 3600000) throw bad('الإلغاء متاح قبل الموعد بـ ' + CANCEL_HOURS + ' ساعة على الأقل');
    db.exec('BEGIN IMMEDIATE');
    try { db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=?, cancelled_by=? WHERE id=?").run(now(), user.role === 'admin' && b.user_id !== user.id ? 'admin' : 'user', b.id); db.prepare('DELETE FROM booking_slots WHERE booking_id=?').run(b.id); manual.recordRefund(b.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    return send(res, 200, { ok: true });
  }
  /* لوحة صاحب الملعب — كل استعلام مقيّد بـ owner_id = المستخدم الحالي */
  if (p.startsWith('/api/owner/') && p !== '/api/owner/register') {
    needRole(user, 'owner');
    if (await manual.roleRoute(req, res, url, user)) return;
    if (await finance.roleRoute(req, res, url, user)) return;
    if (m === 'GET' && p === '/api/owner/stadiums') return send(res, 200, { stadiums: db.prepare('SELECT * FROM stadiums WHERE owner_id=? ORDER BY created_at').all(user.id).map(r => Object.assign(stadiumOut(r), manual.cfgOut(r))) });
    if (m === 'GET' && p === '/api/owner/bookings') {
      const rows = db.prepare(BOOKING_SQL + ' WHERE s.owner_id=? ORDER BY b.date DESC, b.hour DESC').all(user.id);
      const tm = trustScores(rows.map(r => r.user_id));   // نقاط ثقة العميل تظهر لصاحب الملعب بجانب اسمه
      return send(res, 200, { bookings: rows.map(r => Object.assign(bookingOut(r), { userTrust: tm[r.user_id] || null })) });
    }
    if (m === 'POST' && p === '/api/owner/stadiums') {
      if (db.prepare('SELECT COUNT(*) c FROM stadiums WHERE owner_id=?').get(user.id).c >= 10) throw bad('وصلت للحد الأقصى من الملاعب');
      const b = await readBody(req, 20000), st = cleanStadium(Object.assign({ type: '11' }, b)), id = newStadiumId();
      db.prepare('INSERT INTO stadiums(id,owner_id,name,location,location_ar,type,type_label,players,price,rating,features,images,bookable,published,open,close,surface,size,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,0,0,?,?,?,?,?,?,?)')
        .run(id, user.id, st.name, st.location, st.location_ar, st.type, st.type_label, st.players, st.price || 100, st.features || '[]', '[]', st.open || 8, st.close || 24, st.surface || '', st.size || '', st.description || '', now(), now());
      return send(res, 201, { stadium: ownerOut(db.prepare('SELECT * FROM stadiums WHERE id=?').get(id)) });
    }
    if ((mm = p.match(/^\/api\/owner\/stadiums\/(s[a-f0-9]+)$/)) && m === 'PUT') {
      const b = await readBody(req, 20000), o = cleanStadium(b, true);
      if (o.published === 1) { const cur = db.prepare('SELECT price FROM stadiums WHERE id=? AND owner_id=?').get(mm[1], user.id); if (cur && (o.price || cur.price) < 1) throw bad('حدّد السعر قبل النشر'); }
      if (!updateStadium(mm[1], o, user.id)) throw new HttpError(404, 'الملعب غير موجود');
      return send(res, 200, { stadium: ownerOut(db.prepare('SELECT * FROM stadiums WHERE id=?').get(mm[1])) });
    }
    if ((mm = p.match(/^\/api\/owner\/stadiums\/(s[a-f0-9]+)\/images$/))) {
      const s = db.prepare('SELECT * FROM stadiums WHERE id=? AND owner_id=?').get(mm[1], user.id); if (!s) throw new HttpError(404, 'الملعب غير موجود');
      const imgs = JSON.parse(s.images);
      if (m === 'POST') {
        if (imgs.length >= MAX_IMAGES) throw bad('الحد الأقصى ' + MAX_IMAGES + ' صور');
        const b = await readBody(req, 2600000), mt = typeof b.dataUrl === 'string' && b.dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (!mt) throw bad('الصورة يجب أن تكون JPG أو PNG أو WEBP');
        const buf = Buffer.from(mt[2], 'base64'); if (buf.length > 1800000) throw bad('حجم الصورة كبير (الحد 1.8 ميجابايت)');
        const magic = buf.subarray(0, 4).toString('hex'), ext = magic.startsWith('ffd8ff') ? 'jpg' : magic === '89504e47' ? 'png' : (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') ? 'webp' : null;
        if (!ext) throw bad('ملف الصورة غير صالح');
        const name = crypto.randomBytes(12).toString('hex') + '.' + ext; fs.writeFileSync(path.join(UPLOADS, name), buf);
        imgs.push('uploads/' + name); db.prepare('UPDATE stadiums SET images=?, updated_at=? WHERE id=?').run(JSON.stringify(imgs), now(), s.id);
        return send(res, 201, { stadium: ownerOut(db.prepare('SELECT * FROM stadiums WHERE id=?').get(s.id)) });
      }
      if (m === 'DELETE') { const b = await readBody(req, 2000); return send(res, 200, { stadium: dropImage(s.id, b.path, user.id) }); }
    }
    /* إغلاق فترات معيّنة (صيانة / حجز خاص / إجازة) */
    if ((mm = p.match(/^\/api\/owner\/stadiums\/(s[a-f0-9]+)\/blocks(?:\/(\d+))?$/))) {
      const s = db.prepare('SELECT * FROM stadiums WHERE id=? AND owner_id=?').get(mm[1], user.id); if (!s) throw new HttpError(404, 'الملعب غير موجود');
      if (m === 'GET' && !mm[2]) return send(res, 200, { blocks: blocksOf(s.id) });
      if (m === 'POST' && !mm[2]) {
        const b = await readBody(req, 3000), n = cairoNow();
        if (!validDate(b.date) || b.date < n.date || Date.parse(b.date + 'T00:00:00Z') - Date.parse(n.date + 'T00:00:00Z') > 365 * 86400000) throw bad('اختر تاريخًا صحيحًا لا يسبق اليوم', 'date');
        if (!Number.isInteger(b.from) || !Number.isInteger(b.to) || b.from < 0 || b.to > 24 || b.from >= b.to) throw bad('حدّد فترة صحيحة (من/إلى)', 'from');
        if (b.reason != null && (typeof b.reason !== 'string' || b.reason.length > 100)) throw bad('السبب طويل جدًا', 'reason');
        if (db.prepare('SELECT COUNT(*) c FROM stadium_blocks WHERE stadium_id=?').get(s.id).c >= 300) throw bad('وصلت للحد الأقصى من الفترات المغلقة');
        db.exec('BEGIN IMMEDIATE');
        try {
          if (db.prepare("SELECT 1 FROM bookings WHERE stadium_id=? AND date=? AND status IN('confirmed','pending_payment') AND hour<? AND hour+duration>?").get(s.id, b.date, b.to, b.from)) throw new HttpError(409, 'يوجد حجز مؤكد في هذه الفترة؛ ألغِ الحجز أولًا ثم أغلق الفترة');
          db.prepare('INSERT INTO stadium_blocks(stadium_id,date,hour_from,hour_to,reason,created_at) VALUES(?,?,?,?,?,?)').run(s.id, b.date, b.from, b.to, (b.reason || '').trim(), now());
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return send(res, 201, { blocks: blocksOf(s.id) });
      }
      if (m === 'DELETE' && mm[2]) { if (!db.prepare('DELETE FROM stadium_blocks WHERE id=? AND stadium_id=?').run(+mm[2], s.id).changes) throw new HttpError(404, 'الفترة غير موجودة'); return send(res, 200, { blocks: blocksOf(s.id) }); }
    }
    /* المالك يلغي حجزًا على ملعبه (يُسجَّل السبب ويظهر للعميل في «حجوزاتي») */
    if (m === 'POST' && (mm = p.match(/^\/api\/owner\/bookings\/(BK-[A-F0-9]+)\/cancel$/))) {
      const b = db.prepare('SELECT b.* FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=? AND s.owner_id=?').get(mm[1], user.id);
      if (!b) throw new HttpError(404, 'الحجز غير موجود');
      const body = await readBody(req, 2000);
      if (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 200)) throw bad('السبب طويل جدًا');
      if (b.status !== 'confirmed') throw bad('الحجز ملغي بالفعل');
      if (wall(b.date, b.hour) <= cairoNow().wall) throw bad('انتهى موعد الحجز');
      db.exec('BEGIN IMMEDIATE');
      try { db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=?, cancelled_by='owner', cancel_reason=? WHERE id=?").run(now(), (body.reason || '').trim(), b.id); db.prepare('DELETE FROM booking_slots WHERE booking_id=?').run(b.id); manual.recordRefund(b.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'غير موجود');
  }
  /* لوحة المسؤول */
  if (p.startsWith('/api/admin/')) {
    needRole(user, 'admin');
    if (await manual.roleRoute(req, res, url, user)) return;
    if (await finance.roleRoute(req, res, url, user)) return;
    if (m === 'GET' && p === '/api/admin/overview') {
      const codes = db.prepare('SELECT c.*, u.name used_name, u.email used_email FROM owner_codes c LEFT JOIN users u ON u.id=c.used_by ORDER BY c.created_at DESC').all()
        .map(c => ({ id: c.id, hint: c.hint, label: c.label, state: codeState(c), expiresAt: c.expires_at, createdAt: c.created_at, usedAt: c.used_at, usedBy: c.used_by ? { name: c.used_name, email: c.used_email } : null, replacedBy: c.replaced_by }));
      return send(res, 200, {
        bookings: db.prepare(BOOKING_SQL + ' ORDER BY b.created_at DESC').all().map(r => Object.assign(bookingOut(r), { userEmail: (db.prepare('SELECT email FROM users WHERE id=?').get(r.user_id) || {}).email })),
        users: db.prepare("SELECT id,name,email,phone,role,status,created_at createdAt, (SELECT COUNT(*) FROM bookings b WHERE b.user_id=users.id) bookings FROM users ORDER BY id").all(),
        messages: db.prepare('SELECT * FROM messages ORDER BY created_at DESC').all().map(x => ({ id: x.id, name: x.name, email: x.email, subject: x.subject, message: x.message, createdAt: x.created_at })),
        stadiums: db.prepare('SELECT s.*, u.name owner_name FROM stadiums s LEFT JOIN users u ON u.id=s.owner_id ORDER BY s.created_at').all().map(r => Object.assign(stadiumOut(r), manual.cfgOut(r), { ownerName: r.owner_name || null })),
        codes, payments: pay.adminList(),
        owners: db.prepare("SELECT u.id,u.name,u.email,u.phone,u.status,u.created_at createdAt,(SELECT group_concat(name, ' | ') FROM stadiums WHERE owner_id=u.id) stadiums,(SELECT hint FROM owner_codes WHERE used_by=u.id) codeHint FROM users u WHERE u.role='owner' ORDER BY u.id").all()
      });
    }
    if (m === 'POST' && p === '/api/admin/codes') {
      const b = await readBody(req, 2000);
      if (!text(b.label, 3, 80)) throw bad('اكتب اسم صاحب الملعب أو ملاحظة التحقق (3 أحرف على الأقل)', 'label');
      const days = Number.isInteger(b.days) ? b.days : 7; if (days < 1 || days > 90) throw bad('مدة الصلاحية من 1 إلى 90 يومًا', 'days');
      return send(res, 201, createCode(user.id, b.label.trim(), days));
    }
    if ((mm = p.match(/^\/api\/admin\/codes\/(\d+)\/(revoke|replace)$/)) && m === 'POST') {
      const c = db.prepare('SELECT * FROM owner_codes WHERE id=?').get(+mm[1]); if (!c) throw new HttpError(404, 'الكود غير موجود');
      if (c.status === 'used') throw new HttpError(409, 'لا يمكن تعديل كود مستخدم بالفعل');
      if (mm[2] === 'revoke') { db.prepare("UPDATE owner_codes SET status='revoked' WHERE id=? AND status='active'").run(c.id); return send(res, 200, { ok: true }); }
      const b = await readBody(req, 2000), days = Number.isInteger(b.days) ? b.days : 7; if (days < 1 || days > 90) throw bad('مدة الصلاحية من 1 إلى 90 يومًا', 'days');
      db.exec('BEGIN IMMEDIATE');
      try { db.prepare("UPDATE owner_codes SET status='revoked' WHERE id=? AND status='active'").run(c.id); const r = createCode(user.id, c.label, days, c.id); db.exec('COMMIT'); return send(res, 201, r); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if ((mm = p.match(/^\/api\/admin\/stadiums\/(s?[a-z0-9]+)$/)) && m === 'PATCH') {
      const b = await readBody(req, 2000), o = {};
      if (b.price !== undefined) { if (!Number.isInteger(b.price) || b.price < 1 || b.price > 100000) throw bad('أدخل سعرًا صحيحًا'); o.price = b.price; }
      if (b.bookable !== undefined) o.bookable = b.bookable ? 1 : 0;
      if (b.published !== undefined) o.published = b.published ? 1 : 0;
      if (!updateStadium(mm[1], o)) throw new HttpError(404, 'الملعب غير موجود');
      return send(res, 200, { ok: true });
    }
    if ((mm = p.match(/^\/api\/admin\/stadiums\/(s?[a-z0-9]+)$/)) && m === 'PUT') {
      const o = cleanStadium(await readBody(req, 20000), true); if (!Object.keys(o).length) throw bad('لا توجد بيانات للتحديث');
      if (!updateStadium(mm[1], o)) throw new HttpError(404, 'الملعب غير موجود');
      return send(res, 200, { stadium: ownerOut(db.prepare('SELECT * FROM stadiums WHERE id=?').get(mm[1])) });
    }
    if ((mm = p.match(/^\/api\/admin\/stadiums\/(s?[a-z0-9]+)\/images$/)) && m === 'DELETE') { const b = await readBody(req, 2000); return send(res, 200, { stadium: dropImage(mm[1], b.path) }); }
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)\/(suspend|unsuspend)$/)) && m === 'POST') {
      const t = db.prepare('SELECT id, role FROM users WHERE id=?').get(+mm[1]);
      if (!t) throw new HttpError(404, 'هذا الحساب غير موجود');
      if (t.role === 'admin' || t.id === user.id) throw bad('لا يمكن إيقاف حساب المسؤول');
      if (mm[2] === 'suspend') { db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(t.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id); }
      else db.prepare("UPDATE users SET status='active' WHERE id=?").run(t.id);
      return send(res, 200, { ok: true });
    }

    /* حذف حساب لاعب نهائيًا: يُحرر البريد للتسجيل من جديد، ويحذف كل ما يشير إلى المستخدم أو إلى حجوزاته.
       الحذف ديناميكي: نقرأ المفاتيح الأجنبية من قاعدة البيانات نفسها، فأي جدول يُضاف مستقبلًا لا يفشل الحذف بسببه.
       حسابات المسؤولين وأصحاب الملاعب لا تُحذف من هنا (الإيقاف هو الخيار). */
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)$/)) && m === 'DELETE') {
      const t = db.prepare('SELECT id, role, email, name FROM users WHERE id=?').get(+mm[1]);
      if (!t) throw new HttpError(404, 'هذا الحساب غير موجود');
      if (t.id === user.id) throw bad('لا يمكنك حذف حسابك أنت');
      if (t.role === 'admin') throw bad('لا يمكن حذف حساب مسؤول');
      if (t.role === 'owner') throw bad('حساب صاحب الملعب لا يُحذف من هنا. أوقفه بدلًا من ذلك.');
      if (db.prepare('SELECT 1 FROM stadiums WHERE owner_id=? LIMIT 1').get(t.id)) throw bad('هذا الحساب مرتبط بملعب. أوقفه بدلًا من حذفه.');

      const bookingIds = db.prepare('SELECT id FROM bookings WHERE user_id=?').all(t.id).map(b => b.id);
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
      const fks = [];
      for (const name of tables) {
        if (name === 'users' || name === 'bookings' || name === 'stadiums') continue;
        for (const fk of db.prepare('PRAGMA foreign_key_list("' + name.replace(/"/g, '""') + '")').all()) fks.push({ table: name, ref: fk.table, col: fk.from });
      }
      const removed = {};
      const count = (tbl, n) => { if (n) removed[tbl] = (removed[tbl] || 0) + n; };
      /* قاعدة بيانات قديمة قد تحمل صفوفًا يتيمة من نسخ سابقة. نلتقط صورة للانتهاكات القائمة
         قبل الحذف حتى لا نرفض حذفًا سليمًا بسبب مشكلة قديمة لا علاقة لها بهذا الحساب. */
      const fkKey = r => r.table + ':' + r.rowid + ':' + r.parent;
      const before = new Set(db.prepare('PRAGMA foreign_key_check').all().map(fkKey));
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const fk of fks.filter(f => f.ref === 'bookings')) {          // صفوف مرتبطة بالحجوزات: الدفعات، الدفعات اليدوية، أحداث الثقة...
          const st = db.prepare('DELETE FROM "' + fk.table + '" WHERE "' + fk.col + '" = ?');
          for (const id of bookingIds) count(fk.table, st.run(id).changes);
        }
        for (const id of bookingIds) db.prepare('DELETE FROM bookings WHERE id=?').run(id);   // ومواعيدها تُحذف بالـ cascade
        for (const fk of fks.filter(f => f.ref === 'users')) {             // أي صف يشير إلى المستخدم: الجلسات، الرموز، الثقة...
          count(fk.table, db.prepare('DELETE FROM "' + fk.table + '" WHERE "' + fk.col + '" = ?').run(t.id).changes);
        }
        db.prepare('DELETE FROM users WHERE id=?').run(t.id);
        const fresh = db.prepare('PRAGMA foreign_key_check').all().filter(r => !before.has(fkKey(r)));
        if (fresh.length) {
          const where = [...new Set(fresh.map(x => x.table))].join('، ');
          console.error('[حذف حساب] انتهاكات مفاتيح أجنبية بعد الحذف: ' + where);
          throw new HttpError(409, 'تعذّر حذف الحساب لوجود بيانات مرتبطة في: ' + where + '. أوقف الحساب بدلًا من حذفه.');
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch (e2) {}
        if (e instanceof HttpError) throw e;
        console.error('[حذف حساب] فشل حذف المستخدم ' + t.id + ' (' + t.email + '):', e);
        const why = String((e && e.message) || e);
        if (/FOREIGN KEY|constraint/i.test(why)) throw new HttpError(409, 'تعذّر حذف الحساب: ما زالت هناك بيانات مرتبطة به (' + why + '). أوقف الحساب بدلًا من حذفه.');
        throw new HttpError(500, 'تعذّر حذف الحساب: ' + why);
      }
      return send(res, 200, { ok: true, email: t.email, bookings: bookingIds.length, removed });
    }
    if ((mm = p.match(/^\/api\/admin\/messages\/(\d+)$/)) && m === 'DELETE') { db.prepare('DELETE FROM messages WHERE id=?').run(+mm[1]); return send(res, 200, { ok: true }); }
    throw new HttpError(404, 'غير موجود');
  }
  throw new HttpError(404, 'غير موجود');
}

/* ---------- الملفات الثابتة ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
/* سياسة الأمان: كل شيء من نفس الموقع، مع استثناءات ضيقة لخدمات نحتاجها فعليًا.
   Google Identity Services (زر «المتابعة بحساب جوجل») يحتاج: السكربت، إطار الحساب، الاتصال، والأنماط. */
const GSI = 'https://accounts.google.com/gsi/';
const CSP = "default-src 'self'; "
  + "script-src 'self' https://accounts.google.com/gsi/client; "
  + "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://accounts.google.com/gsi/style; "
  + "font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com; "
  + "img-src 'self' data: https://*.googleusercontent.com; "
  + "connect-src 'self' " + GSI + "; "
  + "frame-src https://www.openstreetmap.org " + GSI + "; "
  + "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/* ---------- SEO: وسوم عربية لكل صفحة، robots.txt، sitemap.xml ---------- */
const SITE_AR = 'عالم الشباب', SITE_FULL = 'عالم الشباب 3ALM ELSHABAB';
const escHtml = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function siteBase(req) {
  const env = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (env) return env;
  const dom = (process.env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  if (dom) return 'https://' + dom.replace(/\/+$/, '');
  const host = (req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  return host ? 'https://' + host : '';
}

const SEO_STATIC = {
  '/': ['عالم الشباب — حجز ملاعب كرة القدم في سوهاج', 'احجز ملعب كرة القدم في سوهاج أونلاين في دقيقة: مواعيد متاحة، أسعار واضحة، وتأكيد فوري. عالم الشباب 3ALM ELSHABAB.', 'index,follow'],
  '/stadiums': ['الملاعب المتاحة للحجز — عالم الشباب سوهاج', 'كل ملاعب كرة القدم المتاحة للحجز في سوهاج: سعر الساعة، نوع الملعب، والمواعيد المتاحة.', 'index,follow'],
  '/about': ['عن عالم الشباب — منصة حجز ملاعب سوهاج', 'منصة عالم الشباب لحجز ملاعب كرة القدم في سوهاج: حجز أونلاين سهل لِلّاعبين وأصحاب الملاعب.', 'index,follow'],
  '/contact': ['تواصل معنا — عالم الشباب', 'راسل فريق عالم الشباب لأي استفسار عن حجز ملاعب كرة القدم في سوهاج.', 'index,follow'],
  '/privacy': ['سياسة الخصوصية — عالم الشباب', 'ما البيانات التي نجمعها في منصة عالم الشباب، وكيف نحافظ عليها، وكيف تطلب حذفها.', 'index,follow'],
  '/terms': ['الشروط والأحكام — عالم الشباب', 'شروط استخدام منصة عالم الشباب لحجز ملاعب كرة القدم في سوهاج.', 'index,follow']
};
const SEO_NOINDEX = ['/login', '/register', '/forgot', '/profile', '/my-booking', '/admin', '/owner-login', '/owner-register', '/owner-dashboard', '/checkout', '/payment', '/v',
  '/payments', '/refunds', '/owner/finance', '/owner/subscription', '/subscription'];

function pageSeo(pathname, req) {
  const base = siteBase(req);
  const image = base + '/images/stadium-a.jpg';
  const p = pathname.replace(/\/+$/, '') || '/';
  let title, desc, robots = 'index,follow', canonical = base + p, jsonld = null;
  const st = p.startsWith('/stadium/') ? db.prepare('SELECT id,name,location_ar,location,price,type,type_label,players,open,close,features,images,published FROM stadiums WHERE id=?').get(decodeURIComponent(p.slice(9))) : null;
  if (st && st.published) {
    title = st.name + ' — حجز ملعب في سوهاج | ' + SITE_AR;
    desc = 'احجز ' + st.name + ' في ' + (st.location_ar || st.location) + ' — ' + st.price + ' جنيه للساعة، ' + (st.type_label || st.type) + '. مواعيد متاحة وحجز أونلاين فوري.';
    let feats = []; try { feats = JSON.parse(st.features || '[]'); } catch (e) {}
    jsonld = {
      '@context': 'https://schema.org', '@type': 'SportsActivityLocation',
      name: st.name, url: canonical, image, priceRange: st.price + ' EGP/hour',
      address: { '@type': 'PostalAddress', addressLocality: st.location_ar || st.location, addressRegion: 'Sohag', addressCountry: 'EG' },
      openingHours: 'Mo-Su ' + String(st.open).padStart(2, '0') + ':00-' + String(st.close).padStart(2, '0') + ':00',
      amenityFeature: feats.slice(0, 6).map(f => ({ '@type': 'LocationFeatureSpecification', name: String(f), value: true }))
    };
  } else if (p.startsWith('/stadium/')) {
    title = 'الملعب غير موجود — ' + SITE_AR; desc = 'الملعب غير متاح.'; robots = 'noindex,follow';
  } else if (SEO_STATIC[p]) {
    title = SEO_STATIC[p][0]; desc = SEO_STATIC[p][1]; robots = SEO_STATIC[p][2];
  } else if (SEO_NOINDEX.some(x => p === x || p.startsWith(x + '/'))) {
    title = SITE_AR + ' — حجز ملاعب كرة القدم في سوهاج'; desc = SEO_STATIC['/'][1]; robots = 'noindex,follow';
  } else {
    title = SITE_AR + ' — حجز ملاعب كرة القدم في سوهاج'; desc = SEO_STATIC['/'][1]; robots = 'noindex,follow';
  }
  if (!jsonld) jsonld = {
    '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_FULL, alternateName: ['عالم الشباب', '3ALM ELSHABAB'], url: base + '/', inLanguage: 'ar',
    potentialAction: { '@type': 'SearchAction', target: base + '/stadiums?q={search_term_string}', 'query-input': 'required name=search_term_string' }
  };
  return { title, desc, robots, canonical, image, jsonld };
}

function injectSeo(html, m) {
  const v = (process.env.SITE_VERIFICATION || '').trim();
  const tags = [
    '<title>' + escHtml(m.title) + '</title>',
    '<meta name="description" content="' + escHtml(m.desc) + '">',
    '<link rel="canonical" href="' + escHtml(m.canonical) + '">',
    '<meta name="robots" content="' + escHtml(m.robots) + '">',
    v ? '<meta name="google-site-verification" content="' + escHtml(v) + '">' : '',
    '<meta property="og:site_name" content="' + SITE_FULL + '">',
    '<meta property="og:locale" content="ar_EG">',
    '<meta property="og:type" content="website">',
    '<meta property="og:title" content="' + escHtml(m.title) + '">',
    '<meta property="og:description" content="' + escHtml(m.desc) + '">',
    '<meta property="og:url" content="' + escHtml(m.canonical) + '">',
    '<meta property="og:image" content="' + escHtml(m.image) + '">',
    '<meta property="og:image:alt" content="' + SITE_FULL + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + escHtml(m.title) + '">',
    '<meta name="twitter:description" content="' + escHtml(m.desc) + '">',
    '<meta name="twitter:image" content="' + escHtml(m.image) + '">',
    '<script type="application/ld+json">' + JSON.stringify(m.jsonld).replace(/<\//g, '<\\/') + '</script>'
  ].filter(Boolean).join('\n  ');
  return html.replace(/<title>[\s\S]*?<\/title>/, '').replace('</head>', '  ' + tags + '\n</head>');
}

function robotsTxt(req) {
  const base = siteBase(req);
  return ['User-agent: *', 'Allow: /',
    'Disallow: /admin', 'Disallow: /api/', 'Disallow: /owner-dashboard', 'Disallow: /my-booking', 'Disallow: /profile',
    'Disallow: /checkout/', 'Disallow: /payment/', 'Disallow: /v/', 'Disallow: /reset/', 'Disallow: /verify-email/', '',
    'Sitemap: ' + base + '/sitemap.xml', ''].join('\n');
}

function sitemapXml(req) {
  const base = siteBase(req), today = new Date().toISOString().slice(0, 10);
  const rows = db.prepare('SELECT id FROM stadiums WHERE published=1 ORDER BY id').all();
  const urls = ['/', '/stadiums', '/about', '/contact', '/privacy', '/terms'].map(p => ({ loc: base + p, pri: p === '/' ? '1.0' : '0.7' }))
    .concat(rows.map(r => ({ loc: base + '/stadium/' + encodeURIComponent(r.id), pri: '0.8' })));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(u => '  <url><loc>' + escHtml(u.loc) + '</loc><lastmod>' + today + '</lastmod><changefreq>weekly</changefreq><priority>' + u.pri + '</priority></url>').join('\n')
    + '\n</urlset>\n';
}

function serveStatic(req, res, url) {
  let rel; try { rel = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  const spa = process.env.SERVE_LEGACY !== '1' && fs.existsSync(path.join(DIST, 'index.html')), ROOT = spa ? DIST : LEGACY_ROOT;
  if (rel === '/') rel = '/index.html';
  if (spa && !rel.startsWith('/uploads/') && !path.extname(rel)) rel = '/index.html';   // مسارات React (/checkout/BK-.. إلخ) تعود لـ index.html
  if (spa && rel === '/index.html') {                                                    // وسوم عربية لكل صفحة (تظهر للزوار ولجوجل)
    let html = '';
    try { html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8'); } catch (e) { html = ''; }
    if (html) {
      const out = injectSeo(html, pageSeo(url.pathname, req));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : out);
    }
  }
  const base = rel.startsWith('/uploads/') ? UPLOADS : ROOT, sub = rel.startsWith('/uploads/') ? rel.slice(9) : rel.slice(1);
  const file = path.resolve(base, sub);
  if (!file.startsWith(base + path.sep) || sub.includes('\0')) { res.writeHead(403); return res.end('Forbidden'); }
  const ext = path.extname(file).toLowerCase();
  if (!MIME[ext] || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[ext], 'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : ext === '.jpg' || ext === '.png' || ext === '.webp' ? 'public, max-age=86400' : 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin'); res.setHeader('Content-Security-Policy', CSP);
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (req.method === 'GET' && url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(robotsTxt(req)); }
    else if (req.method === 'GET' && url.pathname === '/sitemap.xml') { res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(sitemapXml(req)); }
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else { res.writeHead(405); res.end(); }
  } catch (e) {
    if (e instanceof HttpError) { if (!res.headersSent) send(res, e.status, Object.assign({ error: e.message, field: e.field }, e.extra || {})); }
    else { console.error('[خطأ 500] ' + req.method + ' ' + url.pathname + ' —', e); if (!res.headersSent) send(res, 500, { error: 'حدث خطأ في الخادم', ref: 'E500' }); }
  }
});
bootstrap().then(() => server.listen(PORT, () => {
  console.log('3ALM ELSHABAB يعمل على http://localhost:' + PORT);
  console.log('[البريد] ' + mail.status());
  console.log('[SMS] ' + sms.status());
})).catch(e => { console.error(e); process.exit(1); });
