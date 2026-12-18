'use strict';
/* النظام المالي للمنصة: اشتراكات أصحاب الملاعب، العمولات، السجل المالي، الاسترداد، والتسويات.
   قواعد ثابتة في هذا الملف:
   - كل المبالغ أعداد صحيحة بالقروش (piasters). لا float في أي حساب أو عمود.
   - الحساب كله على الخادم؛ لا تُقبل أي قيمة مالية من المتصفح.
   - كل كتابة مالية داخل معاملة، ومحمية بمفتاح منع تكرار (idempotency) فلا تُحتسب العمولة مرتين.
   - الحجز يحتفظ بلقطة (snapshot) للخطة والعمولة لحظة إنشائه، فتغيير خطة المالك لا يغيّر حسابات الحجوزات القديمة.
   - لا يُعلَن استرداد "مكتمل" قبل تأكيد بوابة الدفع؛ والتحويل اليدوي يُسجَّل بمرجعه كما أجراه المسؤول. */
const crypto = require('crypto');

const DAY = 86400000;
const FREE = 'free', PREMIUM = 'premium', PLATFORM = 'platform';

/* الخطط: العمولة بنقاط أساس (basis points) — 1000 = 10%، 0 = 0%. */
const PLANS = [
  { id: PREMIUM, name: 'Premium', name_ar: 'بريميوم', price_cents: 50000, duration_days: 90, commission_bp: 0, selectable: 1, sort: 1,
    description: 'اشتراك 500 جنيه لكل 90 يومًا — عمولة 0% على كل حجز', description_en: 'EGP 500 every 90 days — 0% commission on every booking' },
  { id: FREE, name: 'Free', name_ar: 'مجاني', price_cents: 0, duration_days: 0, commission_bp: 1000, selectable: 1, sort: 2,
    description: 'بدون اشتراك — عمولة 10% على كل حجز', description_en: 'No subscription fee — 10% commission on every booking' },
  { id: PLATFORM, name: 'Platform', name_ar: 'ملاعب المنصة', price_cents: 0, duration_days: 0, commission_bp: 10000, selectable: 0, sort: 9,
    description: 'ملاعب مملوكة للمنصة (كل المبلغ إيراد للمنصة)', description_en: 'Platform-owned pitches (full amount is platform revenue)' }
];
const REFUND_REASONS = ['changed_plan', 'weather', 'pitch_unavailable', 'double_booked', 'wrong_payment', 'owner_cancelled', 'other'];
const REFUND_STATUS = ['pending', 'approved', 'rejected', 'processing', 'refunded', 'failed'];

module.exports = function createFinance(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut, pay, paymob, mail } = d;
  const env = process.env;

  /* ================= 1) المخطط والترحيلات ================= */
  db.exec('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)');

  const SCHEMA = `
CREATE TABLE IF NOT EXISTS subscription_plans(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT NOT NULL, price_cents INTEGER NOT NULL,
  duration_days INTEGER NOT NULL, commission_bp INTEGER NOT NULL, selectable INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', description_en TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS owner_subscriptions(
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  status TEXT NOT NULL CHECK(status IN('active','expired','cancelled','superseded')),
  starts_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, price_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EGP',
  payment_id TEXT, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sub_active ON owner_subscriptions(owner_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_sub_owner ON owner_subscriptions(owner_id, created_at);
CREATE TABLE IF NOT EXISTS subscription_payments(
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EGP',
  status TEXT NOT NULL CHECK(status IN('pending','paid','failed','cancelled','expired')),
  mode TEXT NOT NULL DEFAULT 'test', intention_id TEXT, paymob_order_id INTEGER, client_secret TEXT, paymob_txn_id INTEGER,
  subscription_id TEXT, failure_reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, paid_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS ux_subpay_txn ON subscription_payments(paymob_txn_id) WHERE paymob_txn_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subpay_owner ON subscription_payments(owner_id, created_at);
CREATE TABLE IF NOT EXISTS commission_records(
  id INTEGER PRIMARY KEY, booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES users(id), stadium_id TEXT NOT NULL,
  plan_id TEXT NOT NULL, plan_name TEXT NOT NULL, commission_bp INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL, commission_cents INTEGER NOT NULL, owner_cents INTEGER NOT NULL,
  reversed_cents INTEGER NOT NULL DEFAULT 0, gateway_fee_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'accrued' CHECK(status IN('accrued','settled')),
  settlement_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_comm_owner ON commission_records(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comm_status ON commission_records(status);
CREATE TABLE IF NOT EXISTS financial_transactions(
  id INTEGER PRIMARY KEY, owner_id INTEGER, booking_id TEXT, subscription_id TEXT, refund_id TEXT,
  kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EGP',
  idempotency_key TEXT NOT NULL UNIQUE, memo TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_fin_owner ON financial_transactions(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fin_kind ON financial_transactions(kind, created_at);
CREATE TABLE IF NOT EXISTS refund_requests(
  id TEXT PRIMARY KEY, booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL, owner_id INTEGER, stadium_id TEXT NOT NULL,
  payment_id TEXT, amount_cents INTEGER NOT NULL, refunded_cents INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL DEFAULT 'other', reason_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','processing','refunded','failed')),
  method TEXT NOT NULL DEFAULT '', decided_by INTEGER, decided_at INTEGER, decision_note TEXT NOT NULL DEFAULT '',
  gateway_ref TEXT NOT NULL DEFAULT '', gateway_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, processed_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS ux_refund_open ON refund_requests(booking_id) WHERE status IN('pending','approved','processing');
CREATE INDEX IF NOT EXISTS idx_refund_status ON refund_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_refund_user ON refund_requests(user_id);
CREATE TABLE IF NOT EXISTS owner_settlements(
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_start TEXT NOT NULL, period_end TEXT NOT NULL,
  gross_cents INTEGER NOT NULL, commission_cents INTEGER NOT NULL, refunds_cents INTEGER NOT NULL, net_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','pending','paid','cancelled')),
  method TEXT NOT NULL DEFAULT '', reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  created_by INTEGER, created_at INTEGER NOT NULL, paid_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_settle_owner ON owner_settlements(owner_id, created_at);
CREATE TABLE IF NOT EXISTS finance_events(
  event_key TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`;

  const MIGRATIONS = [
    { id: 'finance-001-schema', up: () => db.schema(SCHEMA), down: () => db.exec(`DROP TABLE IF EXISTS finance_events; DROP TABLE IF EXISTS owner_settlements;
      DROP TABLE IF EXISTS refund_requests; DROP TABLE IF EXISTS financial_transactions; DROP TABLE IF EXISTS commission_records;
      DROP TABLE IF EXISTS subscription_payments; DROP TABLE IF EXISTS owner_subscriptions; DROP TABLE IF EXISTS subscription_plans;`) },
    { id: 'finance-002-booking-snapshot', up: () => {
        ensureCol('bookings', 'plan_id', 'TEXT'); ensureCol('bookings', 'plan_name', "TEXT NOT NULL DEFAULT ''");
        ensureCol('bookings', 'commission_bp', 'INTEGER NOT NULL DEFAULT 0'); ensureCol('bookings', 'commission_cents', 'INTEGER NOT NULL DEFAULT 0');
        ensureCol('bookings', 'owner_cents', 'INTEGER NOT NULL DEFAULT 0'); ensureCol('bookings', 'refunded_cents', 'INTEGER NOT NULL DEFAULT 0');
      }, down: () => { /* الأعمدة تبقى: حذفها في SQLite يفقد بيانات الحجوزات. التراجع الآمن = استعادة نسخة احتياطية (docs/MIGRATIONS.md). */ } },
    { id: 'finance-003-plans', up: () => seedPlans(), down: () => db.exec("DELETE FROM subscription_plans WHERE id IN('premium','free','platform')") }
  ];
  function ensureCol(t, c, ddl) { if (!db.prepare('PRAGMA table_info(' + t + ')').all().some(x => x.name === c)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + ddl); }
  function migrate(list) {
    for (const m of list) {
      const key = 'migration:' + m.id;
      if (db.prepare('SELECT 1 FROM meta WHERE k=?').get(key)) continue;
      db.exec('BEGIN IMMEDIATE');
      try { m.up(); db.prepare('INSERT INTO meta(k,v) VALUES(?,?)').run(key, String(now())); db.exec('COMMIT'); console.log('[الترحيل] تم تطبيق ' + m.id); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  }
  /* زرع الخطط: كتابة محمولة تعمل على SQLite وMySQL (بلا ON CONFLICT أو ON DUPLICATE KEY) */
  function seedPlans() {
    const sel = db.prepare('SELECT id FROM subscription_plans WHERE id=?');
    const ins = db.prepare(`INSERT INTO subscription_plans(id,name,name_ar,price_cents,duration_days,commission_bp,selectable,sort,description,description_en)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    const upd = db.prepare(`UPDATE subscription_plans SET name=?, name_ar=?, price_cents=?, duration_days=?, commission_bp=?, selectable=?, sort=?, description=?, description_en=? WHERE id=?`);
    for (const p of PLANS) {
      if (sel.get(p.id)) upd.run(p.name, p.name_ar, p.price_cents, p.duration_days, p.commission_bp, p.selectable, p.sort, p.description, p.description_en, p.id);
      else ins.run(p.id, p.name, p.name_ar, p.price_cents, p.duration_days, p.commission_bp, p.selectable, p.sort, p.description, p.description_en);
    }
  }
  if (db.dialect === 'mysql') {
    /* على MySQL: الجداول والأعمدة كلها في db/schema.mysql.sql ويُطبَّق عند التشغيل، فلا DDL هنا. */
    seedPlans();
  } else {
    migrate(MIGRATIONS);
  }
  const rollback = ids => {   // للتوثيق والاختبار فقط: تُستدعى يدويًا (npm run db:rollback)
    const list = (ids && ids.length ? MIGRATIONS.filter(m => ids.includes(m.id)) : MIGRATIONS).slice().reverse();
    for (const m of list) { db.exec('BEGIN IMMEDIATE'); try { m.down(); db.prepare('DELETE FROM meta WHERE k=?').run('migration:' + m.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } }
  };

  /* ================= 2) الخطط والاشتراكات ================= */
  const cents = v => v / 100;   // للعرض فقط: كل الحساب بالقروش
  const planById = id => db.prepare('SELECT * FROM subscription_plans WHERE id=?').get(String(id || '')) || null;
  const planOut = p => p && ({ id: p.id, name: p.name, nameAr: p.name_ar, price: cents(p.price_cents), priceCents: p.price_cents, durationDays: p.duration_days,
    commissionBp: p.commission_bp, commissionPct: p.commission_bp / 100, currency: paymob.cfg.currency, description: p.description, descriptionEn: p.description_en });
  const plans = () => db.prepare('SELECT * FROM subscription_plans WHERE selectable=1 ORDER BY sort').all().map(planOut);
  const subOut = s => s && ({ id: s.id, planId: s.plan_id, planName: (planById(s.plan_id) || {}).name || s.plan_id, status: s.status, startsAt: s.starts_at, expiresAt: s.expires_at,
    daysLeft: s.status === 'active' ? Math.max(0, Math.ceil((s.expires_at - now()) / DAY)) : 0, price: cents(s.price_cents), currency: s.currency, paymentId: s.payment_id || null, note: s.note });

  function expireSubscriptions() {
    const t = now();
    for (const r of db.prepare("SELECT id FROM owner_subscriptions WHERE status='active' AND expires_at<=?").all(t))
      db.prepare("UPDATE owner_subscriptions SET status='expired', ended_at=?, updated_at=? WHERE id=? AND status='active'").run(t, t, r.id);
    db.prepare("UPDATE subscription_payments SET status='expired', updated_at=? WHERE status='pending' AND created_at<?").run(t, t - 2 * 3600000);
  }
  function activeSubscription(ownerId) {
    expireSubscriptions();
    return db.prepare("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='active' ORDER BY expires_at DESC LIMIT 1").get(ownerId) || null;
  }
  /* الخطة السارية الآن لصاحب الملعب: اشتراك نشط، وإلا المجاني. */
  function planOf(ownerId) {
    if (!ownerId) return planById(PLATFORM) || planById(FREE);
    const s = activeSubscription(ownerId);
    return (s && planById(s.plan_id)) || planById(FREE);
  }
  const commissionOf = (grossCents, bp) => Math.round(grossCents * bp / 10000);   // أعداد صحيحة فقط

  function ledger(kind, amountCents, o) {
    o = o || {};
    if (!Number.isInteger(amountCents) || amountCents === 0) return null;
    const key = o.key || [kind, o.bookingId || '', o.refundId || '', o.subscriptionId || '', o.settlementId || '', amountCents].join(':');
    try {
      db.prepare(`INSERT INTO financial_transactions(owner_id,booking_id,subscription_id,refund_id,kind,amount_cents,currency,idempotency_key,memo,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(o.ownerId == null ? null : o.ownerId, o.bookingId || null, o.subscriptionId || null, o.refundId || null, kind, amountCents, paymob.cfg.currency, key, String(o.memo || '').slice(0, 200), now());
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) return null; throw e; }
    return key;
  }
  function eventOnce(key, kind, ref, source, outcome) {
    try { db.prepare('INSERT INTO finance_events(event_key,kind,ref,source,outcome,created_at) VALUES(?,?,?,?,?,?)').run(key, kind, ref || '', source || '', outcome || '', now()); return true; }
    catch (e) { if (/UNIQUE/i.test(String(e.message))) return false; throw e; }
  }

  /* تسجيل خطة الحجز وعمولته لحظة الإنشاء: تغيير الخطة بعد ذلك لا يمسّه. */
  function snapshotBooking(bookingId) {
    const b = db.prepare('SELECT b.*, s.owner_id AS stadium_owner FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=?').get(bookingId);
    if (!b || b.plan_id) return null;
    const plan = planOf(b.stadium_owner);
    const gross = b.price * 100, commission = commissionOf(gross, plan.commission_bp);
    db.prepare('UPDATE bookings SET plan_id=?, plan_name=?, commission_bp=?, commission_cents=?, owner_cents=? WHERE id=? AND plan_id IS NULL')
      .run(plan.id, plan.name, plan.commission_bp, commission, gross - commission, bookingId);
    return plan;
  }

  /* ترحيل دخل حجز مؤكد إلى السجل المالي — مرة واحدة فقط لكل حجز (UNIQUE على booking_id). */
  function accrue(bookingId) {
    let b = db.prepare('SELECT b.*, s.owner_id AS stadium_owner FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=?').get(bookingId);
    if (!b || b.status !== 'confirmed') return false;
    if (!b.plan_id) { snapshotBooking(bookingId); b = db.prepare('SELECT b.*, s.owner_id AS stadium_owner FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE b.id=?').get(bookingId); }
    if (db.prepare('SELECT 1 FROM commission_records WHERE booking_id=?').get(bookingId)) return false;
    const gross = b.price * 100, commission = commissionOf(gross, b.commission_bp || 0), ownerCents = gross - commission;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT 1 FROM commission_records WHERE booking_id=?').get(bookingId)) { db.exec('COMMIT'); return false; }
      db.prepare(`INSERT INTO commission_records(booking_id,owner_id,stadium_id,plan_id,plan_name,commission_bp,gross_cents,commission_cents,owner_cents,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(bookingId, b.stadium_owner || null, b.stadium_id, b.plan_id || FREE, b.plan_name || '', b.commission_bp || 0, gross, commission, ownerCents, now(), now());
      db.prepare('UPDATE bookings SET commission_cents=?, owner_cents=? WHERE id=?').run(commission, ownerCents, bookingId);
      ledger('platform_commission', commission, { ownerId: b.stadium_owner || null, bookingId, key: 'comm:' + bookingId, memo: 'عمولة المنصة على الحجز ' + bookingId });
      ledger('owner_entitlement', ownerCents, { ownerId: b.stadium_owner || null, bookingId, key: 'ent:' + bookingId, memo: 'مستحق صاحب الملعب على الحجز ' + bookingId });
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return true;
  }
  /* ترحيل أي حجز مؤكد لم يُسجَّل بعد (حجوزات قديمة أو خطوة فاتت). آمن للتكرار. */
  function syncLedger() {
    expireSubscriptions();
    let n = 0;
    for (const r of db.prepare("SELECT b.id FROM bookings b WHERE b.status='confirmed' AND NOT EXISTS(SELECT 1 FROM commission_records c WHERE c.booking_id=b.id) ORDER BY b.created_at LIMIT 300").all()) {
      try { if (accrue(r.id)) n++; } catch (e) { console.error('[المالية] تعذّر ترحيل الحجز ' + r.id + ': ' + e.message); }
    }
    return n;
  }

  /* تذكير المالكين قبل انتهاء الاشتراك (بريد إن كان مضبوطًا، وإلا يُطبع في السجل). مرة واحدة لكل فترة. */
  function notifyExpiring() {
    const t = now();
    for (const s of db.prepare("SELECT s.*, u.email, u.name FROM owner_subscriptions s JOIN users u ON u.id=s.owner_id WHERE s.status='active' AND s.expires_at>? AND s.expires_at<=?").all(t, t + 7 * DAY)) {
      const left = Math.ceil((s.expires_at - t) / DAY), stage = left <= 1 ? '1' : '7';
      if (!eventOnce('subexp' + stage + ':' + s.id, 'subscription_expiry_notice', s.id, 'system', String(left))) continue;
      const plan = planById(s.plan_id) || {};
      const subject = 'اشتراكك في عالم الشباب ينتهي بعد ' + left + ' يوم';
      const text = 'مرحبًا ' + s.name + '،\n\nاشتراك ' + (plan.name_ar || s.plan_id) + ' في منصة عالم الشباب ينتهي في ' + new Date(s.expires_at).toISOString().slice(0, 10) + ' (' + left + ' يوم).\n' +
        'بعد الانتهاء تعود حسابك تلقائيًا إلى الخطة المجانية بعمولة 10% على الحجوزات القادمة، ولا تتأثر الحجوزات السابقة.\n' +
        'للتجديد: لوحة صاحب الملعب ← الاشتراك.\n\nفريق عالم الشباب';
      Promise.resolve(mail.send({ to: s.email, subject, text, html: '<p>' + text.replace(/\n/g, '<br>') + '</p>' })).catch(e => console.error('[المالية] تعذّر إرسال تذكير الاشتراك: ' + e.message));
    }
  }
  setInterval(() => { try { syncLedger(); notifyExpiring(); } catch (e) { console.error('[المالية] ' + e.message); } }, 6 * 3600000).unref();

  /* تفعيل اشتراك مدفوع (أو تجديد). لا يُستدعى إلا بعد تحقق دفع. */
  function activateSubscription({ ownerId, planId, paymentId, note }) {
    const plan = planById(planId);
    if (!plan || !plan.selectable) throw bad('الخطة غير موجودة');
    if (plan.price_cents === 0) return switchToFree(ownerId, note);
    const t = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const cur = db.prepare("SELECT * FROM owner_subscriptions WHERE owner_id=? AND status='active'").get(ownerId);
      let starts = t;
      if (cur && cur.plan_id === planId && cur.expires_at > t) starts = cur.expires_at;   // تجديد نفس الخطة: يبدأ بعد نهاية الحالية
      if (cur) db.prepare("UPDATE owner_subscriptions SET status='superseded', ended_at=?, updated_at=? WHERE id=?").run(t, t, cur.id);
      const id = 'SUB-' + crypto.randomBytes(4).toString('hex').toUpperCase(), expires = starts + plan.duration_days * DAY;
      db.prepare(`INSERT INTO owner_subscriptions(id,owner_id,plan_id,status,starts_at,expires_at,price_cents,currency,payment_id,note,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ownerId, planId, 'active', starts, expires, plan.price_cents, paymob.cfg.currency, paymentId || null, note || '', t, t);
      if (paymentId) db.prepare('UPDATE subscription_payments SET subscription_id=?, updated_at=? WHERE id=?').run(id, t, paymentId);
      ledger('subscription_fee', plan.price_cents, { ownerId, subscriptionId: id, key: 'subfee:' + id, memo: 'اشتراك ' + plan.name });
      db.exec('COMMIT');
      return db.prepare('SELECT * FROM owner_subscriptions WHERE id=?').get(id);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  /* الرجوع للخطة المجانية فورًا: لا يؤثر على الحجوزات السابقة (لكل حجز لقطته). */
  function switchToFree(ownerId, note) {
    const t = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of db.prepare("SELECT id FROM owner_subscriptions WHERE owner_id=? AND status='active'").all(ownerId))
        db.prepare("UPDATE owner_subscriptions SET status='cancelled', ended_at=?, updated_at=?, note=? WHERE id=?").run(t, t, String(note || 'تحويل للخطة المجانية').slice(0, 200), s.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return null;
  }

  /* ================= 3) الاسترداد ================= */
  const CANCEL_HOURS = 24;
  const REFUND_LABEL = { pending: 'بانتظار المراجعة', approved: 'تمت الموافقة', rejected: 'مرفوض', processing: 'جاري التنفيذ', refunded: 'تم الاسترداد', failed: 'فشل الاسترداد' };
  const REASON_LABEL = { changed_plan: 'تغيير الموعد أو الملعب', weather: 'سوء الأحوال الجوية', pitch_unavailable: 'الملعب غير متاح', double_booked: 'حجز مزدوج', wrong_payment: 'تحويل خاطئ', owner_cancelled: 'ألغى صاحب الملعب الحجز', other: 'سبب آخر' };

  /* المبلغ المحصّل فعليًا لهذا الحجز ووسيلة تحصيله (Paymob أو تحويل يدوي مؤكَّد). */
  function capturedFor(bookingId) {
    const p = db.prepare("SELECT * FROM payments WHERE booking_id=? AND status IN('paid','refunded') ORDER BY COALESCE(paid_at, created_at) DESC, id DESC LIMIT 1").get(bookingId);
    if (p) return { cents: p.amount_cents, method: 'paymob', paymentId: p.id, txnId: p.paymob_txn_id || null };
    const m = db.prepare("SELECT * FROM manual_payments WHERE booking_id=? AND status='paid'").get(bookingId);
    if (m) return { cents: m.amount * 100, method: 'manual', paymentId: m.id, txnId: null };
    const b = db.prepare('SELECT paid_at, price FROM bookings WHERE id=?').get(bookingId);
    if (b && b.paid_at) return { cents: b.price * 100, method: 'manual', paymentId: null, txnId: null };
    return null;
  }
  const refundedTotal = (bookingId, exceptId) => db.prepare("SELECT COALESCE(SUM(refunded_cents),0) s FROM refund_requests WHERE booking_id=? AND status='refunded' AND id<>?")
    .get(bookingId, exceptId || '').s;

  const REFUND_SQL = `SELECT r.*, b.date, b.hour, b.duration, b.price, b.status AS booking_status, b.stadium_id AS b_stadium,
      s.name AS stadium_name, s.owner_id AS stadium_owner, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
    FROM refund_requests r JOIN bookings b ON b.id=r.booking_id JOIN stadiums s ON s.id=b.stadium_id JOIN users u ON u.id=r.user_id`;
  const refundOut = r => r && ({
    id: r.id, bookingId: r.booking_id, amount: cents(r.amount_cents), amountCents: r.amount_cents, refunded: cents(r.refunded_cents),
    reasonCode: r.reason_code, reason: r.reason_text, reasonLabel: REASON_LABEL[r.reason_code] || REASON_LABEL.other,
    status: r.status, statusLabel: REFUND_LABEL[r.status] || r.status, method: r.method,
    decisionNote: r.decision_note, gatewayRef: r.gateway_ref, gatewayError: r.gateway_error,
    createdAt: r.created_at, decidedAt: r.decided_at || null, processedAt: r.processed_at || null,
    booking: { id: r.booking_id, date: r.date, hour: r.hour, duration: r.duration, status: r.booking_status, stadiumName: r.stadium_name, stadiumId: r.b_stadium },
    user: r.user_name ? { name: r.user_name, email: r.user_email, phone: r.user_phone } : null
  });

  function createRefundRequest(user, body) {
    const bookingId = typeof body.bookingId === 'string' ? body.bookingId : '';
    const b = db.prepare(BOOKING_SQL + ' WHERE b.id=?').get(bookingId);
    if (!b) throw new HttpError(404, 'الحجز غير موجود');
    if (b.user_id !== user.id && user.role !== 'admin') throw new HttpError(403, 'غير مصرّح');
    const cap = capturedFor(b.id);
    if (!cap) throw bad('هذا الحجز غير مدفوع، فلا يوجد مبلغ لاسترداده');
    const remaining = cap.cents - refundedTotal(b.id);
    if (remaining <= 0) throw bad('تم استرداد كامل المبلغ بالفعل');
    if (b.status !== 'cancelled') {
      if (b.status !== 'confirmed') throw bad('لا يمكن طلب استرداد لهذا الحجز في حالته الحالية');
      if (wall(b.date, b.hour) - cairoNow().wall < CANCEL_HOURS * 3600000) throw bad('الاسترداد متاح قبل الموعد بـ ' + CANCEL_HOURS + ' ساعة على الأقل');
    }
    const reasonCode = REFUND_REASONS.includes(body.reasonCode) ? body.reasonCode : 'other';
    const reasonText = typeof body.reasonText === 'string' ? body.reasonText.trim().slice(0, 300) : '';
    if (reasonCode === 'other' && reasonText.length < 5) throw bad('اكتب سبب الاسترداد', 'reasonText');
    const s = db.prepare('SELECT owner_id FROM stadiums WHERE id=?').get(b.stadium_id) || {};
    const id = 'RF-' + crypto.randomBytes(4).toString('hex').toUpperCase(), t = now();
    try {
      db.prepare(`INSERT INTO refund_requests(id,booking_id,user_id,owner_id,stadium_id,payment_id,amount_cents,reason_code,reason_text,status,method,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, b.id, b.user_id, s.owner_id || null, b.stadium_id, cap.paymentId || null, remaining, reasonCode, reasonText, 'pending', cap.method, t, t);
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, 'يوجد طلب استرداد مفتوح لهذا الحجز بالفعل'); throw e; }
    return db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
  }

  function decideRefund(adminUser, id, action, body) {
    const r = db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
    if (!r) throw new HttpError(404, 'طلب الاسترداد غير موجود');
    if (r.status !== 'pending') throw bad('تمت مراجعة هذا الطلب بالفعل');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '', t = now();
    /* استرداد جزئي: المسؤول يحدد مبلغًا أقل من المتبقي (بالجنيه أو بالقروش). لا يتجاوز المتبقي أبدًا. */
    if (action !== 'reject' && (body.amount != null || body.amountCents != null)) {
      const cap = capturedFor(r.booking_id);
      if (!cap) throw bad('لا توجد دفعة محصّلة لهذا الحجز');
      const remaining = cap.cents - refundedTotal(r.booking_id, id);
      const wanted = body.amountCents != null ? Math.round(+body.amountCents) : Math.round(+body.amount * 100);
      if (!Number.isInteger(wanted) || wanted <= 0) throw bad('مبلغ الاسترداد غير صحيح', 'amount');
      if (wanted > remaining) throw bad('مبلغ الاسترداد يتجاوز المتبقي القابل للاسترداد (' + cents(remaining) + ' جنيه)', 'amount');
      db.prepare('UPDATE refund_requests SET amount_cents=?, updated_at=? WHERE id=?').run(wanted, t, id);
    }
    if (action === 'reject') {
      if (note.length < 3) throw bad('اكتب سبب الرفض', 'note');
      db.prepare("UPDATE refund_requests SET status='rejected', decided_by=?, decided_at=?, decision_note=?, updated_at=? WHERE id=? AND status='pending'").run(adminUser.id, t, note, t, id);
    } else db.prepare("UPDATE refund_requests SET status='approved', decided_by=?, decided_at=?, decision_note=?, updated_at=? WHERE id=? AND status='pending'").run(adminUser.id, t, note, t, id);
    return db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
  }

  /* تسجيل الاسترداد النهائي: لا يُستدعى إلا بعد تأكيد البوابة (أو بعد تحويل يدوي أثبته المسؤول بمرجعه). */
  function finalizeRefund(id, opt) {
    const t = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
      if (!r) throw new HttpError(404, 'طلب الاسترداد غير موجود');
      if (r.status === 'refunded') { db.exec('COMMIT'); return r; }   // منع الاسترداد المزدوج
      const amount = r.amount_cents;
      db.prepare("UPDATE refund_requests SET status='refunded', refunded_cents=?, gateway_ref=?, decision_note=?, processed_at=?, updated_at=? WHERE id=?")
        .run(amount, String(opt.gatewayRef || '').slice(0, 80), String(opt.note || r.decision_note).slice(0, 300), t, t, id);
      const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(r.booking_id);
      const comm = db.prepare('SELECT * FROM commission_records WHERE booking_id=?').get(r.booking_id);
      const bp = b && b.commission_bp != null ? b.commission_bp : 0;
      const commRev = comm ? Math.min(comm.commission_cents - comm.reversed_cents, commissionOf(amount, bp)) : 0;
      const ownerRev = amount - commRev;
      ledger('commission_reversal', -commRev, { ownerId: r.owner_id, bookingId: r.booking_id, refundId: id, key: 'crev:' + id, memo: 'عكس عمولة بعد استرداد' });
      ledger('owner_entitlement_reversal', -ownerRev, { ownerId: r.owner_id, bookingId: r.booking_id, refundId: id, key: 'erev:' + id, memo: 'خصم مستحق بعد استرداد' });
      ledger('refund', -amount, { ownerId: r.owner_id, bookingId: r.booking_id, refundId: id, key: 'refund:' + id, memo: 'مبلغ مسترد للعميل' });
      if (comm) db.prepare('UPDATE commission_records SET reversed_cents=reversed_cents+?, updated_at=? WHERE id=?').run(commRev, t, comm.id);
      if (b) {
        const total = (b.refunded_cents || 0) + amount, cap = capturedFor(b.id), full = !!cap && total >= cap.cents;
        db.prepare('UPDATE bookings SET refunded_cents=?, refund_amount=?, refund_status=? WHERE id=?').run(total, total, full ? 'refunded' : 'partial', b.id);
        if (full && b.status === 'confirmed') {   // استرداد كامل لحجز قائم: يُلغى ويُحرَّر الموعد
          db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=?, cancelled_by='refund', cancel_reason=? WHERE id=? AND status='confirmed'").run(t, 'استرداد كامل', b.id);
          db.prepare('DELETE FROM booking_slots WHERE booking_id=?').run(b.id);
        }
        if (full) db.prepare("UPDATE payments SET status='refunded', updated_at=? WHERE booking_id=? AND status='paid'").run(t, b.id);
      }
      db.exec('COMMIT');
      return db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  async function processRefund(adminUser, id, body) {
    const r = db.prepare('SELECT * FROM refund_requests WHERE id=?').get(id);
    if (!r) throw new HttpError(404, 'طلب الاسترداد غير موجود');
    if (r.status === 'refunded') throw bad('تم استرداد هذا الطلب بالفعل');
    if (r.status !== 'approved') throw bad('لا يمكن تنفيذ الاسترداد قبل الموافقة على الطلب');
    const cap = capturedFor(r.booking_id);
    if (!cap) throw bad('لا توجد دفعة محصّلة لهذا الحجز');
    if (r.amount_cents > cap.cents - refundedTotal(r.booking_id, id)) throw bad('مبلغ الاسترداد يتجاوز المبلغ المتبقي القابل للاسترداد');
    const t = now();
    if (cap.method === 'paymob') {
      if (!paymob.cfg.enabled) throw new HttpError(409, 'بوابة الدفع غير مفعّلة على الخادم؛ لا يمكن تنفيذ استرداد إلكتروني');
      if (!cap.txnId) throw bad('رقم عملية Paymob غير مسجّل لهذا الحجز. استردّه من لوحة Paymob ثم سجّله من هنا كتحويل يدوي بمرجعه');
      db.prepare("UPDATE refund_requests SET status='processing', method='paymob', gateway_error='', updated_at=? WHERE id=? AND status='approved'").run(t, id);
      const res = await paymob.refund({ transactionId: cap.txnId, amountCents: r.amount_cents });
      if (res.error && res.status === 0) {   // لا رد من البوابة: لا نعيد المحاولة تلقائيًا
        db.prepare("UPDATE refund_requests SET status='approved', gateway_error=?, updated_at=? WHERE id=?").run('لا رد من Paymob — راجع لوحة Paymob قبل إعادة المحاولة', t, id);
        throw new HttpError(502, 'لم يصل رد من بوابة الدفع. لا تُعِد المحاولة قبل مراجعة لوحة Paymob');
      }
      if (!res.ok || !res.body || res.body.success !== true) {
        const msg = 'HTTP ' + res.status + ' ' + JSON.stringify(res.body || {}).slice(0, 200);
        db.prepare("UPDATE refund_requests SET status='failed', gateway_error=?, updated_at=? WHERE id=?").run(msg, t, id);
        throw new HttpError(502, 'رفضت بوابة الدفع عملية الاسترداد: ' + msg);
      }
      return finalizeRefund(id, { gatewayRef: String(res.body.id || ''), note: 'استرداد عبر Paymob' });
    }
    const ref = typeof body.reference === 'string' ? body.reference.trim() : '';
    if (!/^[\p{L}\p{N} _./#-]{3,60}$/u.test(ref)) throw bad('اكتب مرجع التحويل الذي أرسلته للعميل', 'reference');
    return finalizeRefund(id, { gatewayRef: ref, note: (typeof body.note === 'string' && body.note.trim()) || 'استرداد يدوي' });
  }

  /* استرداد سجّله المالك/المسؤول يدويًا لحجز دفع يدوي (يحافظ على المسار القديم في لوحة المالك). */
  function markRefundObligation(bookingId, byUser) {
    const r = db.prepare("SELECT * FROM refund_requests WHERE booking_id=? AND status IN('pending','approved','processing') ORDER BY created_at DESC LIMIT 1").get(bookingId);
    if (!r) return null;
    if (r.method !== 'manual' && !byUser) return null;
    return finalizeRefund(r.id, { gatewayRef: 'owner-marked', note: 'أكّد صاحب الملعب رد المبلغ خارج المنصة' });
  }

  /* ================= 4) التسويات والتقارير ================= */
  const dayStart = s => Date.parse(String(s) + 'T00:00:00Z');
  const ownerBalance = ownerId => db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM financial_transactions
    WHERE owner_id=? AND kind IN('owner_entitlement','owner_entitlement_reversal','gateway_fee','adjustment','settlement_paid')`).get(ownerId).s;

  function settlementOut(s) {
    return s && ({ id: s.id, ownerId: s.owner_id, ownerName: s.owner_name || null, periodStart: s.period_start, periodEnd: s.period_end,
      gross: cents(s.gross_cents), commission: cents(s.commission_cents), refunds: cents(s.refunds_cents), net: cents(s.net_cents),
      status: s.status, method: s.method, reference: s.reference, note: s.note, createdAt: s.created_at, paidAt: s.paid_at || null });
  }
  function settlementPreview(ownerId, from, to) {
    const a = dayStart(from), b = dayStart(to) + DAY;
    const c = db.prepare("SELECT COALESCE(SUM(gross_cents),0) gross, COALESCE(SUM(commission_cents),0) comm, COALESCE(SUM(reversed_cents),0) rev FROM commission_records WHERE owner_id=? AND created_at>=? AND created_at<?").get(ownerId, a, b);
    const r = db.prepare("SELECT COALESCE(SUM(refunded_cents),0) s FROM refund_requests WHERE owner_id=? AND status='refunded' AND processed_at>=? AND processed_at<?").get(ownerId, a, b);
    const net = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM financial_transactions WHERE owner_id=? AND created_at>=? AND created_at<?
      AND kind IN('owner_entitlement','owner_entitlement_reversal','gateway_fee','adjustment')`).get(ownerId, a, b).s;
    return { ownerId, periodStart: from, periodEnd: to, gross: cents(c.gross), commission: cents(c.comm - c.rev), refunds: cents(r.s), net: cents(net), grossCents: c.gross, commissionCents: c.comm - c.rev, refundsCents: r.s, netCents: net };
  }
  function createSettlement(adminUser, body) {
    const ownerId = +body.ownerId;
    if (!Number.isInteger(ownerId) || !db.prepare("SELECT 1 FROM users WHERE id=? AND role='owner'").get(ownerId)) throw bad('اختر صاحب ملعب صحيحًا', 'ownerId');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(body.to || '')) throw bad('حدّد فترة صحيحة (من/إلى)', 'from');
    if (body.from > body.to) throw bad('بداية الفترة بعد نهايتها', 'from');
    const p = settlementPreview(ownerId, body.from, body.to);
    if (p.netCents <= 0) throw bad('لا يوجد مستحق لهذا المالك في هذه الفترة');
    const id = 'ST-' + crypto.randomBytes(4).toString('hex').toUpperCase(), t = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`INSERT INTO owner_settlements(id,owner_id,period_start,period_end,gross_cents,commission_cents,refunds_cents,net_cents,status,note,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ownerId, body.from, body.to, p.grossCents, p.commissionCents, p.refundsCents, p.netCents, 'pending', String(body.note || '').slice(0, 200), adminUser.id, t);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return db.prepare('SELECT * FROM owner_settlements WHERE id=?').get(id);
  }
  function paySettlement(adminUser, id, body) {
    const s = db.prepare('SELECT * FROM owner_settlements WHERE id=?').get(id);
    if (!s) throw new HttpError(404, 'التسوية غير موجودة');
    if (s.status === 'paid') throw bad('هذه التسوية مسجّلة كمدفوعة بالفعل');
    if (s.status === 'cancelled') throw bad('هذه التسوية ملغاة');
    const ref = typeof body.reference === 'string' ? body.reference.trim().slice(0, 60) : '';
    if (ref.length < 2) throw bad('اكتب مرجع التحويل (رقم العملية أو ملاحظة)', 'reference');
    const t = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE owner_settlements SET status='paid', method=?, reference=?, paid_at=?, note=CASE WHEN ?='' THEN note ELSE ? END WHERE id=?")
        .run(String(body.method || 'bank_transfer').slice(0, 30), ref, t, String(body.note || ''), String(body.note || '').slice(0, 200), id);
      ledger('settlement_paid', -s.net_cents, { ownerId: s.owner_id, settlementId: id, key: 'settle:' + id, memo: 'تسوية مدفوعة ' + ref });
      db.prepare("UPDATE commission_records SET status='settled', settlement_id=?, updated_at=? WHERE owner_id=? AND status='accrued' AND created_at>=? AND created_at<?")
        .run(id, t, s.owner_id, dayStart(s.period_start), dayStart(s.period_end) + DAY);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return db.prepare('SELECT * FROM owner_settlements WHERE id=?').get(id);
  }
  const settlementsOf = ownerId => db.prepare(`SELECT s.*, u.name owner_name FROM owner_settlements s JOIN users u ON u.id=s.owner_id
    ${ownerId ? 'WHERE s.owner_id=?' : ''} ORDER BY s.created_at DESC LIMIT 100`).all(...(ownerId ? [ownerId] : [])).map(settlementOut);

  function ownerFinance(ownerId) {
    syncLedger();
    const sub = activeSubscription(ownerId), plan = planOf(ownerId);
    const c = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(gross_cents),0) gross, COALESCE(SUM(commission_cents),0) comm, COALESCE(SUM(owner_cents),0) own, COALESCE(SUM(reversed_cents),0) rev FROM commission_records WHERE owner_id=?").get(ownerId);
    const rf = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN status='refunded' THEN refunded_cents ELSE 0 END),0) done,
      COALESCE(SUM(CASE WHEN status IN('pending','approved','processing','failed') THEN amount_cents ELSE 0 END),0) open FROM refund_requests WHERE owner_id=?`).get(ownerId);
    const bookings = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END),0) ok FROM bookings b JOIN stadiums s ON s.id=b.stadium_id WHERE s.owner_id=?").get(ownerId);
    const payRows = db.prepare(`SELECT p.*, b.date, b.hour, s.name stadium_name FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN stadiums s ON s.id=b.stadium_id
      WHERE s.owner_id=? ORDER BY p.created_at DESC LIMIT 50`).all(ownerId);
    /* التحويلات اليدوية المؤكَّدة (InstaPay / محفظة) جزء من إيراد المالك، فتُعرض مع مدفوعات البطاقة */
    const manRows = db.prepare(`SELECT m.*, b.date, b.hour, s.name stadium_name FROM manual_payments m JOIN bookings b ON b.id=m.booking_id JOIN stadiums s ON s.id=b.stadium_id
      WHERE s.owner_id=? AND m.status='paid' ORDER BY m.created_at DESC LIMIT 50`).all(ownerId);
    const subPays = db.prepare('SELECT * FROM subscription_payments WHERE owner_id=? ORDER BY created_at DESC LIMIT 50').all(ownerId);
    return {
      plan: { current: planOut(plan), subscription: subOut(sub), plans: plans(), history: db.prepare('SELECT * FROM owner_subscriptions WHERE owner_id=? ORDER BY created_at DESC LIMIT 20').all(ownerId).map(subOut) },
      totals: { bookings: bookings.n, confirmed: bookings.ok, gross: cents(c.gross), commission: cents(c.comm - c.rev), commissionCents: c.comm - c.rev,
        ownerNet: cents(c.own - c.rev), ownerNetCents: c.own - c.rev, reversed: cents(c.rev), refundsPaid: cents(rf.done), refundsOpen: cents(rf.open), refundsCount: rf.n,
        unpaidBalance: cents(ownerBalance(ownerId)), unpaidCents: ownerBalance(ownerId) },
      payments: payRows.map(p => ({ id: p.id, bookingId: p.booking_id, stadiumName: p.stadium_name, date: p.date, hour: p.hour, amount: cents(p.amount_cents), status: p.status, mode: p.mode, method: 'paymob', createdAt: p.created_at, paidAt: p.paid_at || null }))
        .concat(manRows.map(m => ({ id: m.id, bookingId: m.booking_id, stadiumName: m.stadium_name, date: m.date, hour: m.hour, amount: m.amount, status: 'paid', mode: 'manual', method: m.method, createdAt: m.created_at, paidAt: m.decided_at || null })))
        .sort((a, b) => b.createdAt - a.createdAt),
      subscriptionPayments: subPays.map(spOut),
      refunds: db.prepare(REFUND_SQL + ' WHERE r.owner_id=? ORDER BY r.created_at DESC LIMIT 50').all(ownerId).map(refundOut),
      settlements: settlementsOf(ownerId)
    };
  }

  const spOut = sp => sp && ({ id: sp.id, planId: sp.plan_id, amount: cents(sp.amount_cents), currency: sp.currency, status: sp.status, mode: sp.mode, createdAt: sp.created_at, paidAt: sp.paid_at || null, subscriptionId: sp.subscription_id || null, failureReason: sp.failure_reason });

  function platformFinance(q) {
    syncLedger();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? dayStart(q.from) : 0;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? dayStart(q.to) + DAY : now() + DAY;
    const sum = kinds => db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM financial_transactions WHERE kind IN(' + kinds.map(() => '?').join(',') + ') AND created_at>=? AND created_at<?').get(...kinds, from, to).s;
    const commAccrued = db.prepare('SELECT COALESCE(SUM(commission_cents),0) c, COALESCE(SUM(reversed_cents),0) r FROM commission_records WHERE created_at>=? AND created_at<?').get(from, to);
    const refs = db.prepare("SELECT COALESCE(SUM(CASE WHEN status='refunded' THEN refunded_cents ELSE 0 END),0) done, COUNT(*) n FROM refund_requests WHERE created_at>=? AND created_at<?").get(from, to);
    const ownerRows = db.prepare(`SELECT u.id, u.name, u.email, (SELECT COUNT(*) FROM stadiums WHERE owner_id=u.id) stadiums,
      (SELECT COALESCE(SUM(gross_cents),0) FROM commission_records WHERE owner_id=u.id) gross,
      (SELECT COALESCE(SUM(commission_cents-reversed_cents),0) FROM commission_records WHERE owner_id=u.id) comm,
      (SELECT plan_id FROM owner_subscriptions WHERE owner_id=u.id AND status='active' ORDER BY expires_at DESC LIMIT 1) plan_id,
      (SELECT expires_at FROM owner_subscriptions WHERE owner_id=u.id AND status='active' ORDER BY expires_at DESC LIMIT 1) expires_at
      FROM users u WHERE u.role='owner' ORDER BY u.id`).all();
    return {
      period: { from: q.from || null, to: q.to || null },
      totals: { commissionAccrued: cents(commAccrued.c), commissionReversed: cents(commAccrued.r), commissionNet: cents(commAccrued.c - commAccrued.r),
        subscriptionRevenue: cents(sum(['subscription_fee'])), refundsPaid: cents(refs.done), refundsCount: refs.n,
        ownerPayable: cents(db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM financial_transactions WHERE owner_id IS NOT NULL AND kind IN('owner_entitlement','owner_entitlement_reversal','gateway_fee','adjustment','settlement_paid')").get().s),
        settlementsPaid: cents(Math.abs(sum(['settlement_paid']))) },
      transactions: db.prepare(`SELECT t.*, u.name owner_name FROM financial_transactions t LEFT JOIN users u ON u.id=t.owner_id
        WHERE 1=1 ${q.kind ? 'AND t.kind=?' : ''} AND t.created_at>=? AND t.created_at<? ORDER BY t.created_at DESC, t.id DESC LIMIT 300`)
        .all(...(q.kind ? [q.kind] : []), from, to)
        .map(t => ({ id: t.id, kind: t.kind, amount: cents(t.amount_cents), currency: t.currency, ownerId: t.owner_id, ownerName: t.owner_name || null,
          bookingId: t.booking_id, subscriptionId: t.subscription_id, refundId: t.refund_id, memo: t.memo, createdAt: t.created_at })),
      refunds: db.prepare(REFUND_SQL + (q.refundStatus ? ' WHERE r.status=?' : '') + ' ORDER BY r.created_at DESC LIMIT 300').all(...(q.refundStatus ? [q.refundStatus] : [])).map(refundOut),
      failedPayments: db.prepare(`SELECT p.*, u.email FROM payments p LEFT JOIN users u ON u.id=p.user_id WHERE p.status='failed' ORDER BY p.created_at DESC LIMIT 50`)
        .all().map(p => ({ id: p.id, bookingId: p.booking_id, userEmail: p.email, amount: cents(p.amount_cents), failureReason: p.failure_reason, createdAt: p.created_at })),
      subscriptions: ownerRows.map(o => ({ ownerId: o.id, name: o.name, email: o.email, stadiums: o.stadiums, gross: cents(o.gross), commission: cents(o.comm),
        planId: o.plan_id || FREE, planName: (planById(o.plan_id || FREE) || {}).name || FREE, expiresAt: o.expires_at || null, daysLeft: o.expires_at ? Math.max(0, Math.ceil((o.expires_at - now()) / DAY)) : 0 })),
      settlements: settlementsOf(null),
      subscriptionPayments: db.prepare('SELECT sp.*, u.name owner_name, u.email owner_email FROM subscription_payments sp JOIN users u ON u.id=sp.owner_id ORDER BY sp.created_at DESC LIMIT 100').all()
        .map(sp => Object.assign(spOut(sp), { ownerName: sp.owner_name, ownerEmail: sp.owner_email }))
    };
  }

  /* ================= 5) دفع الاشتراك عبر Paymob ================= */
  async function subscriptionCheckout(owner, planId) {
    const plan = planById(planId);
    if (!plan || !plan.selectable) throw bad('الخطة غير موجودة', 'planId');
    if (plan.price_cents === 0) { switchToFree(owner.id, 'اختيار الخطة المجانية'); return { plan: planOut(plan), switched: true, payment: null, checkoutUrl: null }; }
    if (!paymob.cfg.enabled) throw new HttpError(409, 'الدفع الإلكتروني غير مفعّل على الخادم بعد. فعّل Paymob (وضع الاختبار يكفي) أو اختر الخطة المجانية');
    if (limited('subpay:' + owner.id, 10, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
    let pay2 = db.prepare("SELECT * FROM subscription_payments WHERE owner_id=? AND plan_id=? AND status='pending' AND created_at>? ORDER BY created_at DESC LIMIT 1").get(owner.id, plan.id, now() - 10 * 60000);
    if (pay2 && pay2.client_secret) return { plan: planOut(plan), payment: spOut(pay2), checkoutUrl: paymob.checkoutUrl(pay2.client_secret) };
    const id = 'SUB-' + crypto.randomBytes(4).toString('hex').toUpperCase(), t = now();
    db.prepare(`INSERT INTO subscription_payments(id,owner_id,plan_id,amount_cents,currency,status,mode,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id, owner.id, plan.id, plan.price_cents, paymob.cfg.currency, 'pending', paymob.cfg.mode || 'test', t, t);
    const row = db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(id), u = db.prepare('SELECT name,email,phone FROM users WHERE id=?').get(owner.id);
    let it;
    try {
      it = await paymob.createIntention({
        amountCents: plan.price_cents,
        items: [{ name: ('اشتراك ' + plan.name).slice(0, 50), amount: plan.price_cents, description: ('Owner subscription ' + plan.id + ' ' + plan.duration_days + ' days').slice(0, 250), quantity: 1 }],
        billing: paymob.billingFor(u.name, u.phone, u.email), customer: { first_name: String(u.name || 'Owner').split(/\s+/)[0].slice(0, 50), last_name: 'Owner', email: u.email },
        extras: { subscription_payment_id: id, plan_id: plan.id, owner_id: owner.id }, specialReference: id,
        redirectionUrl: paymob.cfg.appUrl + '/subscription/result/' + id, expirationSeconds: 1800
      });
    } catch (e) {
      console.error('[المالية] فشل إنشاء نية دفع الاشتراك: ' + e.message);
      db.prepare("UPDATE subscription_payments SET status='failed', failure_reason='gateway_error', updated_at=? WHERE id=?").run(now(), id);
      throw new HttpError(502, 'تعذّر الاتصال ببوابة الدفع حاليًا. حاول مرة أخرى بعد قليل');
    }
    db.prepare('UPDATE subscription_payments SET intention_id=?, paymob_order_id=?, client_secret=?, updated_at=? WHERE id=?')
      .run(String(it.id || ''), Number.isInteger(+it.intention_order_id) ? +it.intention_order_id : null, it.client_secret, now(), id);
    return { plan: planOut(plan), payment: spOut(Object.assign(row, { status: 'pending' })), checkoutUrl: paymob.checkoutUrl(it.client_secret) };
  }

  function applySubscriptionTx(p, tx, source) {
    const key = ['sub', tx.txnId, +tx.success, +tx.pending, +tx.voided].join(':');
    if (!eventOnce(key, 'subscription_tx', p.id, source, '')) return { matched: true, outcome: 'duplicate' };
    const t = now();
    if (tx.success && !tx.pending && !tx.voided) {
      if (tx.amountCents !== p.amount_cents || tx.currency !== p.currency) {
        db.prepare('UPDATE subscription_payments SET failure_reason=?, updated_at=? WHERE id=?').run('amount_mismatch: ' + tx.amountCents + ' ' + tx.currency, t, p.id);
        console.error('[المالية] مبلغ اشتراك غير مطابق ' + p.id);
        return { matched: true, outcome: 'amount_mismatch' };
      }
      if (p.status === 'paid') return { matched: true, outcome: 'already_paid' };
      db.prepare("UPDATE subscription_payments SET status='paid', paid_at=?, paymob_txn_id=?, updated_at=? WHERE id=? AND status<>'paid'").run(t, tx.txnId, t, p.id);
      let sub = null;
      try { sub = activateSubscription({ ownerId: p.owner_id, planId: p.plan_id, paymentId: p.id, note: 'دفع Paymob (' + source + ')' }); }
      catch (e) { console.error('[المالية] تعذّر تفعيل الاشتراك بعد الدفع ' + p.id + ': ' + e.message); }
      return { matched: true, outcome: 'paid', subscription: sub };
    }
    if (tx.pending) return { matched: true, outcome: 'pending' };
    if (!tx.success) {
      db.prepare("UPDATE subscription_payments SET status='failed', failure_reason=?, updated_at=? WHERE id=? AND status='pending'").run(tx.reason || 'declined', t, p.id);
      return { matched: true, outcome: 'failed' };
    }
    return { matched: true, outcome: 'ignored' };
  }

  /* يستقبل كل إشعار دفع لا يخص حجزًا (من server/payments.js). يعيد {matched}. */
  function onGatewayTransaction(obj) {
    try {
      const tx = paymob.normalizeTx(obj);
      let sp = tx.merchantOrderId && /^SUB-[A-F0-9]{8}$/.test(tx.merchantOrderId) ? db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(tx.merchantOrderId) : null;
      if (!sp && tx.orderId != null) sp = db.prepare('SELECT * FROM subscription_payments WHERE paymob_order_id=?').get(tx.orderId) || null;
      if (sp) return applySubscriptionTx(sp, tx, 'webhook');
      if (tx.refunded && tx.txnId) {   // إشعار العملية الأم بعد استرداد: تأكيد نهائي من البوابة
        const pr = db.prepare('SELECT * FROM payments WHERE paymob_txn_id=?').get(tx.txnId);
        if (pr) {
          const r = db.prepare("SELECT * FROM refund_requests WHERE booking_id=? AND status='processing' ORDER BY created_at DESC LIMIT 1").get(pr.booking_id);
          if (r) { finalizeRefund(r.id, { gatewayRef: 'paymob:' + tx.txnId, note: 'تأكيد الاسترداد من إشعار Paymob' }); return { matched: true, outcome: 'refund_confirmed' }; }
        }
      }
      return { matched: false };
    } catch (e) { console.error('[المالية] تعذّر معالجة إشعار دفع: ' + e.message); return { matched: false }; }
  }

  async function inquireSubscription(p) {
    if (!paymob.cfg.enabled || !paymob.cfg.apiKey || p.status === 'paid') return false;
    try {
      const tx = await paymob.inquire({ merchantOrderId: p.id, orderId: p.paymob_order_id });
      if (!tx) return false;
      applySubscriptionTx(p, tx, 'inquiry'); return true;
    } catch (e) { console.error('[المالية] فشل الاستعلام عن دفعة الاشتراك: ' + e.message); return false; }
  }

  /* ================= 6) المسارات ================= */
  const refundList = (where, args) => db.prepare(REFUND_SQL + ' ' + where + ' ORDER BY r.created_at DESC LIMIT 200').all(...args).map(refundOut);

  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname; let mm;
    if (p.startsWith('/api/refunds')) {
      needRole(user, 'user', 'owner', 'admin');
      if (m === 'POST' && p === '/api/refunds') {
        if (limited('refreq:' + user.id, 10, 3600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
        const r = createRefundRequest(user, await readBody(req, 3000));
        return send(res, 201, { refund: refundOut(db.prepare(REFUND_SQL + ' WHERE r.id=?').get(r.id)) }), true;
      }
      if (m === 'GET' && (p === '/api/refunds/mine' || p === '/api/refunds')) {
        return send(res, 200, { refunds: refundList('WHERE r.user_id=?', [user.id]), reasons: REFUND_REASONS.map(k => ({ code: k, label: REASON_LABEL[k] })) }), true;
      }
      if (m === 'GET' && (mm = p.match(/^\/api\/refunds\/(RF-[A-F0-9]{8})$/))) {
        const r = db.prepare(REFUND_SQL + ' WHERE r.id=?').get(mm[1]);
        if (!r || (r.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'طلب الاسترداد غير موجود');
        return send(res, 200, { refund: refundOut(r) }), true;
      }
      throw new HttpError(404, 'غير موجود');
    }
    if (p === '/api/payments/history' && m === 'GET') {
      needRole(user, 'user', 'owner', 'admin');
      const pays = db.prepare(`SELECT p.*, b.date, b.hour, b.duration, s.id stadium_id, s.name stadium_name, b.status booking_status
        FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN stadiums s ON s.id=b.stadium_id WHERE p.user_id=? ORDER BY p.created_at DESC LIMIT 200`).all(user.id);
      const mans = db.prepare(`SELECT m.*, b.date, b.hour, b.duration, s.id stadium_id, s.name stadium_name, b.status booking_status
        FROM manual_payments m JOIN bookings b ON b.id=m.booking_id JOIN stadiums s ON s.id=b.stadium_id WHERE m.user_id=? ORDER BY m.created_at DESC LIMIT 200`).all(user.id);
      /* حجوزات الدفع التجريبي (أو المؤكدة قديمًا بلا صف دفع): تُعرض بوسمها ولا تُعدّ دفعة حقيقية */
      const demos = db.prepare(`SELECT b.*, s.id stadium_id, s.name stadium_name FROM bookings b JOIN stadiums s ON s.id=b.stadium_id
        WHERE b.user_id=? AND b.pay_method='demo' AND b.status IN('confirmed','cancelled','expired')
        AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.booking_id=b.id) AND NOT EXISTS(SELECT 1 FROM manual_payments m WHERE m.booking_id=b.id)
        ORDER BY b.created_at DESC LIMIT 100`).all(user.id);
      const rows = pays.map(x => ({ kind: 'card', id: x.id, bookingId: x.booking_id, amount: cents(x.amount_cents), currency: x.currency, status: x.status, mode: x.mode,
        createdAt: x.created_at, paidAt: x.paid_at || null, stadiumId: x.stadium_id, stadiumName: x.stadium_name, date: x.date, hour: x.hour, duration: x.duration,
        bookingStatus: x.booking_status, needsReview: !!x.review_note, method: 'paymob', refundable: true }))
        .concat(mans.map(x => ({ kind: 'manual', id: x.id, bookingId: x.booking_id, amount: x.amount, currency: paymob.cfg.currency, status: x.status === 'paid' ? 'paid' : x.status,
          mode: 'manual', createdAt: x.created_at, paidAt: x.decided_at || null, stadiumId: x.stadium_id, stadiumName: x.stadium_name, date: x.date, hour: x.hour,
          duration: x.duration, bookingStatus: x.booking_status, method: x.method, needsReview: false, refundable: x.status === 'paid' })))
        .concat(demos.map(x => ({ kind: 'demo', id: 'DEMO-' + x.id, bookingId: x.id, amount: x.price, currency: paymob.cfg.currency, status: x.status === 'confirmed' ? 'paid' : x.status,
          mode: 'demo', createdAt: x.created_at, paidAt: x.paid_at || null, stadiumId: x.stadium_id, stadiumName: x.stadium_name, date: x.date, hour: x.hour,
          duration: x.duration, bookingStatus: x.status, method: 'demo', needsReview: false, refundable: false })))
        .sort((a, b) => b.createdAt - a.createdAt);
      const refunds = refundList('WHERE r.user_id=?', [user.id]);
      return send(res, 200, { payments: rows, refunds, summary: { paid: cents(rows.filter(r => r.status === 'paid').reduce((n, r) => n + Math.round(r.amount * 100), 0)),
        refunded: cents(refunds.filter(r => r.status === 'refunded').reduce((n, r) => n + r.amountCents, 0)), count: rows.length } }), true;
    }
    if (p.startsWith('/api/subscriptions')) {
      needRole(user, 'owner');
      const mine = () => ({ current: planOut(planOf(user.id)), subscription: subOut(activeSubscription(user.id)), plans: plans(),
        history: db.prepare('SELECT * FROM owner_subscriptions WHERE owner_id=? ORDER BY created_at DESC LIMIT 20').all(user.id).map(subOut),
        payments: db.prepare('SELECT * FROM subscription_payments WHERE owner_id=? ORDER BY created_at DESC LIMIT 50').all(user.id).map(spOut) });
      if (m === 'GET' && p === '/api/subscriptions/plans') return send(res, 200, { plans: plans(), current: planOut(planOf(user.id)), subscription: subOut(activeSubscription(user.id)) }), true;
      if (m === 'GET' && p === '/api/subscriptions/mine') return send(res, 200, mine()), true;
      if (m === 'POST' && p === '/api/subscriptions/checkout') {
        const b = await readBody(req, 1000);
        return send(res, 201, await subscriptionCheckout(user, String(b.planId || ''))), true;
      }
      if (m === 'POST' && p === '/api/subscriptions/free') {
        await readBody(req, 1000); switchToFree(user.id, 'اختيار الخطة المجانية');
        return send(res, 200, mine()), true;
      }
      if (m === 'GET' && (mm = p.match(/^\/api\/subscriptions\/payments\/(SUB-[A-F0-9]{8})$/))) {
        const sp = db.prepare('SELECT * FROM subscription_payments WHERE id=? AND owner_id=?').get(mm[1], user.id);
        if (!sp) throw new HttpError(404, 'الدفعة غير موجودة');
        return send(res, 200, { payment: spOut(sp), subscription: subOut(activeSubscription(user.id)), current: planOut(planOf(user.id)) }), true;
      }
      if (m === 'POST' && (mm = p.match(/^\/api\/subscriptions\/payments\/(SUB-[A-F0-9]{8})\/refresh$/))) {
        await readBody(req, 500);
        let sp = db.prepare('SELECT * FROM subscription_payments WHERE id=? AND owner_id=?').get(mm[1], user.id);
        if (!sp) throw new HttpError(404, 'الدفعة غير موجودة');
        await inquireSubscription(sp); sp = db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(sp.id);
        return send(res, 200, { payment: spOut(sp), subscription: subOut(activeSubscription(user.id)), current: planOut(planOf(user.id)) }), true;
      }
      throw new HttpError(404, 'غير موجود');
    }
    return false;
  }

  async function roleRoute(req, res, url, user) {
    const m = req.method, p = url.pathname, role = user.role; let mm;
    if (role === 'owner') {
      if (m === 'GET' && p === '/api/owner/finance') return send(res, 200, ownerFinance(user.id)), true;
      if (m === 'GET' && p === '/api/owner/refunds') return send(res, 200, { refunds: refundList('WHERE r.owner_id=?', [user.id]) }), true;
    }
    if (role === 'admin') {
      if (m === 'GET' && p === '/api/admin/finance') {
        const q = Object.fromEntries(url.searchParams.entries());
        return send(res, 200, platformFinance(q)), true;
      }
      if (m === 'GET' && p === '/api/admin/refunds') {
        const st = url.searchParams.get('status') || '';
        return send(res, 200, { refunds: refundList(st && REFUND_STATUS.includes(st) ? 'WHERE r.status=?' : 'WHERE 1=1', st && REFUND_STATUS.includes(st) ? [st] : []) }), true;
      }
      if (m === 'POST' && (mm = p.match(/^\/api\/admin\/refunds\/(RF-[A-F0-9]{8})\/(approve|reject)$/))) {
        const r = decideRefund(user, mm[1], mm[2] === 'approve' ? 'approve' : 'reject', await readBody(req, 2000));
        return send(res, 200, { refund: refundOut(db.prepare(REFUND_SQL + ' WHERE r.id=?').get(r.id)) }), true;
      }
      if (m === 'POST' && (mm = p.match(/^\/api\/admin\/refunds\/(RF-[A-F0-9]{8})\/process$/))) {
        const r = await processRefund(user, mm[1], await readBody(req, 2000));
        return send(res, 200, { refund: refundOut(db.prepare(REFUND_SQL + ' WHERE r.id=?').get(r.id)) }), true;
      }
      if (m === 'GET' && p === '/api/admin/settlements') return send(res, 200, { settlements: settlementsOf(null) }), true;
      if (m === 'POST' && p === '/api/admin/settlements') {
        const s = createSettlement(user, await readBody(req, 2000));
        return send(res, 201, { settlement: settlementOut(db.prepare('SELECT s.*, u.name owner_name FROM owner_settlements s JOIN users u ON u.id=s.owner_id WHERE s.id=?').get(s.id)) }), true;
      }
      if (m === 'POST' && (mm = p.match(/^\/api\/admin\/settlements\/(ST-[A-F0-9]{8})\/pay$/))) {
        const s = paySettlement(user, mm[1], await readBody(req, 2000));
        return send(res, 200, { settlement: settlementOut(db.prepare('SELECT s.*, u.name owner_name FROM owner_settlements s JOIN users u ON u.id=s.owner_id WHERE s.id=?').get(s.id)) }), true;
      }
      if (m === 'POST' && p === '/api/admin/subscriptions') {   // تفعيل اشتراك مدفوع خارج المنصة (تحويل بنكي مثلًا) بتسجيل صريح
        const b = await readBody(req, 2000), ownerId = +b.ownerId;
        if (!Number.isInteger(ownerId) || !db.prepare("SELECT 1 FROM users WHERE id=? AND role='owner'").get(ownerId)) throw bad('اختر صاحب ملعب صحيحًا', 'ownerId');
        const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
        if (note.length < 3) throw bad('اكتب سبب/مرجع التفعيل اليدوي', 'note');
        const sub = activateSubscription({ ownerId, planId: String(b.planId || PREMIUM), note: 'تفعيل يدوي: ' + note });
        return send(res, 201, { subscription: subOut(sub) }), true;
      }
      if (m === 'POST' && (mm = p.match(/^\/api\/admin\/subscriptions\/(SUB-[A-F0-9]{8})\/cancel$/))) {
        const s = db.prepare('SELECT * FROM owner_subscriptions WHERE id=?').get(mm[1]);
        if (!s) throw new HttpError(404, 'الاشتراك غير موجود');
        if (s.status !== 'active') throw bad('هذا الاشتراك غير نشط');
        const b = await readBody(req, 2000), note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
        db.prepare("UPDATE owner_subscriptions SET status='cancelled', ended_at=?, updated_at=?, note=? WHERE id=?").run(now(), now(), note || 'إلغاء إداري', s.id);
        return send(res, 200, { ok: true }), true;
      }
    }
    return false;
  }

  return {
    route, roleRoute, plans, planOf, planOut, snapshotBooking, accrue, syncLedger, onBookingConfirmed: id => { snapshotBooking(id); return accrue(id); },
    onGatewayTransaction, expireSubscriptions, activateSubscription, switchToFree, notifyExpiring, ownerFinance, platformFinance,
    createRefundRequest, decideRefund, processRefund, finalizeRefund, markRefundObligation, capturedFor, refundedTotal,
    settlementsOf, createSettlement, paySettlement, subscriptionCheckout, _migrate: migrate, _rollback: rollback, _plans: PLANS, REFUND_REASONS, REFUND_STATUS
  };
};
