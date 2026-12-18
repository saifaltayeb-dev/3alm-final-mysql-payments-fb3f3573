'use strict';
/* نظام الدفع عبر Paymob (Unified Checkout / Intention API) — بدون أي حزم خارجية.
   - مبلغ الدفع يُحسب على الخادم فقط من سعر الحجز المحفوظ في قاعدة البيانات.
   - العميل يُحوَّل لصفحة Paymob المستضافة؛ لا تمر بيانات البطاقة بموقعنا إطلاقًا ولا تُخزَّن.
   - الحجز لا يصبح "confirmed" إلا بعد التحقق على الخادم: توقيع HMAC-SHA512 للـ webhook (أو استعلام مباشر من Paymob)،
     مع مطابقة رقم العملية والمبلغ والعملة. زيارة صفحة النجاح لا تُغيّر أي حالة.
   - الدفع مفعّل فقط عند PAYMENTS_ENABLED=1؛ غير ذلك يعمل النظام القديم (تأكيد فوري) كما كان. */
const crypto = require('crypto');

const HOLD_GRACE_MS = 120000;   // مهلة سماح بعد انتهاء الحجز المؤقت قبل تحرير الموعد (لتأخر الـ webhook)

module.exports = function createPayments(d) {
  const { db, now, HttpError, bad, send, readBody, needRole, limited, cairoNow, wall, BOOKING_SQL, bookingOut, stadiumOut } = d;
  const checkoutGuard = d.checkoutGuard || (() => {});   // يمنع Paymob لملعب أوقفه صاحبه أو لحجز أُرسل تحويله اليدوي
  const env = process.env;

  /* ---------- الإعدادات: كلها من العميل المشترك server/paymob.js ---------- */
  const paymob = d.paymob;
  const cfg = paymob.cfg;
  const hooks = d.hooks || {};   // خطّافات: hooks.confirmed(bookingId) لتسجيل دخل الحجز في السجل المالي

  /* ---------- قاعدة البيانات ---------- */
  db.schema(`CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, booking_id TEXT NOT NULL REFERENCES bookings(id), user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EGP',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','paid','failed','cancelled','expired','refunded')),
  mode TEXT NOT NULL DEFAULT 'test', intention_id TEXT, paymob_order_id INTEGER, client_secret TEXT, paymob_txn_id INTEGER,
  failure_reason TEXT NOT NULL DEFAULT '', review_note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, paid_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(paymob_order_id);
CREATE TABLE IF NOT EXISTS payment_events(id INTEGER PRIMARY KEY, payment_id TEXT, event_key TEXT NOT NULL UNIQUE, source TEXT NOT NULL, paymob_txn_id INTEGER,
  success INTEGER, amount_cents INTEGER, outcome TEXT NOT NULL, created_at INTEGER NOT NULL);`);

  const newPayId = () => 'PAY-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const payOut = p => p && ({ id: p.id, bookingId: p.booking_id, status: p.status, amount: p.amount_cents / 100, currency: p.currency, mode: p.mode, createdAt: p.created_at, paidAt: p.paid_at || null, needsReview: !!p.review_note });
  const checkoutPage = bookingId => (cfg.appUrl || '') + '/checkout/' + bookingId;

  /* ---------- انتهاء الحجوزات غير المدفوعة ---------- */
  function expireStale() {
    if (!cfg.enabled && !db.prepare("SELECT 1 FROM bookings WHERE status='pending_payment' LIMIT 1").get()) return;
    const t = now();
    const rows = db.prepare("SELECT id FROM bookings WHERE status='pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at<=?").all(t - HOLD_GRACE_MS);
    for (const r of rows) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (db.prepare("UPDATE bookings SET status='expired' WHERE id=? AND status='pending_payment'").run(r.id).changes) {
          db.prepare('DELETE FROM booking_slots WHERE booking_id=?').run(r.id);
          db.prepare("UPDATE payments SET status='expired', updated_at=? WHERE booking_id=? AND status='pending'").run(t, r.id);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); console.error(e); }
    }
  }

  /* ---------- Paymob: إنشاء Intention (التنفيذ في server/paymob.js) ---------- */
  function billingFor(user, booking) { return paymob.billingFor(booking.name || user.name, booking.phone || user.phone, user.email); }
  async function createIntention(payment, booking, stadium, user) {
    const amt = payment.amount_cents, b = billingFor(user, booking);
    return paymob.createIntention({
      amountCents: amt,
      items: [{ name: String(stadium.name).slice(0, 50), amount: amt, description: ('Stadium booking ' + booking.id + ' ' + booking.date + ' ' + booking.hour + ':00 x' + booking.duration + 'h').slice(0, 250), quantity: 1 }],
      billing: b, customer: { first_name: b.first_name, last_name: b.last_name, email: b.email },
      extras: { booking_id: booking.id, payment_id: payment.id }, specialReference: payment.id,
      redirectionUrl: cfg.appUrl + '/payment/result/' + payment.id, expirationSeconds: Math.round(cfg.holdMs / 1000)
    });
  }
  const checkoutUrl = cs => paymob.checkoutUrl(cs);
  const hmacValid = (obj, given) => paymob.hmacValid(obj, given);
  const normalizeTx = (o, fallbackMerchantId) => paymob.normalizeTx(o, fallbackMerchantId);

  /* ---------- تطبيق نتيجة عملية مُتحقَّق منها على الدفعة والحجز (ذرّي + بدون تكرار) ---------- */
  function applyTransaction(tx, source) {
    let p = tx.merchantOrderId && /^PAY-[A-F0-9]{8}$/.test(tx.merchantOrderId) ? db.prepare('SELECT * FROM payments WHERE id=?').get(tx.merchantOrderId) : null;
    if (!p && tx.orderId != null) p = db.prepare('SELECT * FROM payments WHERE paymob_order_id=?').get(tx.orderId) || null;
    if (!p) { console.warn('[الدفع] عملية بلا دفعة مطابقة (txn ' + tx.txnId + ')'); return { matched: false }; }
    if (p.paymob_order_id != null && tx.orderId != null && +p.paymob_order_id !== tx.orderId) { console.error('[الدفع] رقم الطلب لا يطابق: ' + p.id); return { matched: true, outcome: 'order_mismatch' }; }
    if (tx.integrationId != null && !cfg.integrationIds.includes(tx.integrationId)) { console.error('[الدفع] Integration غير متوقع: ' + p.id); return { matched: true, outcome: 'integration_mismatch' }; }
    const key = [tx.txnId, +tx.success, +tx.pending, +tx.voided, +tx.refunded].join(':'), t = now();
    let outcome;
    db.exec('BEGIN IMMEDIATE');
    try {
      p = db.prepare('SELECT * FROM payments WHERE id=?').get(p.id);
      const bk = db.prepare('SELECT * FROM bookings WHERE id=?').get(p.booking_id);
      const evIns = db.prepare('INSERT OR IGNORE INTO payment_events(payment_id,event_key,source,paymob_txn_id,success,amount_cents,outcome,created_at) VALUES(?,?,?,?,?,?,?,?)');
      if (db.prepare('SELECT 1 FROM payment_events WHERE event_key=?').get(key)) { db.exec('COMMIT'); return { matched: true, outcome: 'duplicate', payment: p }; }
      const note = n => db.prepare("UPDATE payments SET review_note=?, updated_at=? WHERE id=?").run(n, t, p.id);
      if (tx.success && !tx.pending && !tx.voided && !tx.refunded && !tx.auth) {
        if (tx.amountCents !== p.amount_cents || tx.currency !== p.currency) { note('amount_mismatch: paid ' + tx.amountCents + ' ' + tx.currency + ' expected ' + p.amount_cents + ' ' + p.currency); outcome = 'amount_mismatch'; console.error('[الدفع] مبلغ غير مطابق ' + p.id); }
        else if (p.status === 'paid') { if (p.paymob_txn_id !== tx.txnId) note('duplicate_payment_needs_refund: txn ' + tx.txnId); outcome = 'already_paid'; }
        else {
          db.prepare("UPDATE payments SET status='paid', paid_at=?, paymob_txn_id=?, failure_reason='', updated_at=? WHERE id=? AND status<>'paid'").run(t, tx.txnId, t, p.id);
          outcome = 'paid';
          if (bk.status === 'pending_payment') db.prepare("UPDATE bookings SET status='confirmed', hold_expires_at=NULL WHERE id=? AND status='pending_payment'").run(bk.id);
          else if (bk.status === 'expired') {   // دفع متأخر بعد تحرير الموعد: نعيد الحجز فقط إن كان الموعد ما زال متاحًا
            const free = !db.prepare('SELECT 1 FROM booking_slots WHERE stadium_id=? AND date=? AND hour>=? AND hour<?').get(bk.stadium_id, bk.date, bk.hour, bk.hour + bk.duration)
              && !db.prepare('SELECT 1 FROM stadium_blocks WHERE stadium_id=? AND date=? AND hour_from<? AND hour_to>?').get(bk.stadium_id, bk.date, bk.hour + bk.duration, bk.hour)
              && wall(bk.date, bk.hour) > cairoNow().wall;
            if (free) {
              const ins = db.prepare('INSERT INTO booking_slots(stadium_id,date,hour,booking_id) VALUES(?,?,?,?)'); for (let k = 0; k < bk.duration; k++) ins.run(bk.stadium_id, bk.date, bk.hour + k, bk.id);
              db.prepare("UPDATE bookings SET status='confirmed', hold_expires_at=NULL WHERE id=?").run(bk.id); outcome = 'paid_after_expiry_restored';
            } else { note('paid_after_expiry_slot_unavailable_REFUND_NEEDED'); outcome = 'paid_after_expiry_conflict'; console.error('[الدفع] دفع متأخر والموعد غير متاح — يلزم استرداد ' + p.id); }
          } else if (bk.status === 'cancelled') { note('paid_after_cancel_REFUND_NEEDED'); outcome = 'paid_after_cancel'; console.error('[الدفع] دفع بعد إلغاء الحجز — يلزم استرداد ' + p.id); }
          else if (bk.status === 'confirmed') { note('duplicate_payment_needs_refund: booking already confirmed'); outcome = 'duplicate_payment'; console.error('[الدفع] دفعة مكررة لحجز مؤكد ' + p.id); }
        }
      } else if (tx.pending) outcome = 'pending';
      else if (tx.voided || tx.refunded) {
        if (p.status === 'paid') { db.prepare("UPDATE payments SET status='refunded', review_note=?, updated_at=? WHERE id=?").run('refunded_or_voided_in_paymob: review booking manually', t, p.id); outcome = 'refunded'; } else outcome = 'ignored_void';
      } else if (!tx.success) {
        if (p.status === 'pending') { db.prepare("UPDATE payments SET status='failed', failure_reason=?, updated_at=? WHERE id=? AND status='pending'").run(tx.reason || 'declined', t, p.id); outcome = 'failed'; } else outcome = 'ignored_failure';
      } else outcome = 'ignored';
      evIns.run(p.id, key, source, tx.txnId, +tx.success, tx.amountCents, outcome, t);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (outcome === 'paid' || outcome === 'paid_after_expiry_restored') {
      try { hooks.confirmed && hooks.confirmed(p.booking_id); } catch (e) { console.error('[الدفع] تعذّر تسجيل دخل الحجز في السجل المالي: ' + e.message); }
    }
    return { matched: true, outcome, payment: db.prepare('SELECT * FROM payments WHERE id=?').get(p.id) };
  }

  /* ---------- الاستعلام المباشر من Paymob (اختياري، يتطلب PAYMOB_API_KEY) ---------- */
  const lastInquiry = new Map();
  async function inquire(p) {
    if (!cfg.enabled || !cfg.apiKey || p.status === 'paid') return false;
    if (now() - (lastInquiry.get(p.id) || 0) < 3000) return false; lastInquiry.set(p.id, now());
    try {
      const tx = await paymob.inquire({ merchantOrderId: p.id, orderId: p.paymob_order_id });
      if (!tx) return false;
      applyTransaction(tx, 'inquiry'); return true;
    } catch (e) { console.error('[الدفع] فشل الاستعلام:', e.message); return false; }
  }

  /* ---------- مساعدات المسارات ---------- */
  const latestPayment = bid => db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY created_at DESC, id DESC LIMIT 1').get(bid) || null;
  function ownBooking(user, id) {
    const b = db.prepare(BOOKING_SQL + ' WHERE b.id=?').get(id);
    if (!b || (b.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الحجز غير موجود');
    return b;
  }
  function detail(user, bookingRow, payRow) {
    const st = db.prepare('SELECT * FROM stadiums WHERE id=?').get(bookingRow.stadium_id), s = stadiumOut(st);
    const holdLeft = bookingRow.status === 'pending_payment' && bookingRow.hold_expires_at ? Math.max(0, bookingRow.hold_expires_at - now()) : 0;
    return {
      enabled: cfg.enabled, mode: cfg.mode || null, booking: bookingOut(bookingRow), payment: payOut(payRow),
      stadium: { id: s.id, name: s.name, location: s.location, locationAr: s.locationAr, image: s.image, price: s.price },
      holdSecondsLeft: Math.ceil(holdLeft / 1000),
      canPay: cfg.enabled && bookingRow.status === 'pending_payment' && holdLeft > 0 && (!payRow || payRow.status !== 'paid')
    };
  }
  function cancelUnpaid(user, bookingId) {   // إلغاء حجز لم يُدفع بعد (لا توجد أموال لاسترجاعها)
    const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(bookingId);
    if (!b || (b.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الحجز غير موجود');
    if (b.status !== 'pending_payment') throw bad('هذا الحجز ليس بانتظار الدفع');
    db.exec('BEGIN IMMEDIATE');
    try {
      const paid = db.prepare("SELECT 1 FROM payments WHERE booking_id=? AND status='paid'").get(b.id);
      if (paid) throw bad('تم الدفع لهذا الحجز بالفعل');
      db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=?, cancelled_by='user', hold_expires_at=NULL WHERE id=? AND status='pending_payment'").run(now(), b.id);
      db.prepare('DELETE FROM booking_slots WHERE booking_id=?').run(b.id);
      db.prepare("UPDATE payments SET status='cancelled', updated_at=? WHERE booking_id=? AND status='pending'").run(now(), b.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  const inflight = new Set();
  /* ---------- المسارات ---------- */
  async function route(req, res, url, user) {
    const m = req.method, p = url.pathname; let mm;
    if (m === 'GET' && p === '/api/payments/config') return send(res, 200, { enabled: cfg.enabled, demo: !cfg.enabled && process.env.PAYMENT_DEMO !== '0', currency: cfg.currency, mode: cfg.mode || null, holdMinutes: cfg.enabled ? cfg.holdMs / 60000 : 0 });

    /* Webhook من Paymob: بلا جلسة؛ الأمان كله من التوقيع */
    if (m === 'POST' && p === '/api/payments/paymob/webhook') {
      if (!cfg.enabled) throw new HttpError(404, 'غير موجود');
      const body = await readBody(req, 200000), obj = body && body.obj;
      if (!obj || typeof obj !== 'object' || !hmacValid(obj, url.searchParams.get('hmac'))) { console.warn('[الدفع] webhook بتوقيع غير صالح مرفوض'); throw new HttpError(401, 'invalid signature'); }
      const r = applyTransaction(normalizeTx(obj), 'webhook');
      if (!r.matched && hooks.onUnmatchedTx) {   // قد تكون العملية دفعة اشتراك مالك (server/finance.js) على نفس الـ webhook
        try { const f = hooks.onUnmatchedTx(obj); if (f && f.matched) return send(res, 200, { ok: true, outcome: f.outcome }); }
        catch (e) { console.error('[المالية] تعذّر معالجة إشعار دفع اشتراك: ' + e.message); }
      }
      return send(res, 200, { ok: true, outcome: r.outcome || 'unmatched' });   // 200 دائمًا لتوقيع صحيح كي لا يعيد Paymob الإرسال بلا فائدة
    }

    needRole(user, 'user', 'owner', 'admin');
    if (!cfg.enabled) throw new HttpError(404, 'الدفع الإلكتروني غير مفعّل');

    if (m === 'POST' && p === '/api/payments/checkout') {
      if (limited('pay:' + user.id, 20, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
      const b = await readBody(req, 2000);
      if (typeof b.bookingId !== 'string' || !/^BK-[A-F0-9]+$/.test(b.bookingId)) throw bad('رقم الحجز غير صحيح');
      const bk = db.prepare('SELECT * FROM bookings WHERE id=? AND user_id=?').get(b.bookingId, user.id);   // الدفع لصاحب الحجز فقط
      if (!bk) throw new HttpError(404, 'الحجز غير موجود');
      if (bk.status === 'confirmed') throw bad('هذا الحجز مدفوع ومؤكد بالفعل');
      if (bk.status !== 'pending_payment') throw new HttpError(409, 'انتهت مهلة الدفع أو تم إلغاء الحجز. احجز موعدًا جديدًا');
      if (!bk.hold_expires_at || bk.hold_expires_at <= now()) throw new HttpError(409, 'انتهت مهلة الدفع لهذا الحجز. احجز موعدًا جديدًا');
      if (db.prepare("SELECT 1 FROM payments WHERE booking_id=? AND status='paid'").get(bk.id)) throw bad('تم دفع هذا الحجز بالفعل');
      checkoutGuard(bk);
      const amountCents = bk.price * 100;   // المبلغ من الخادم فقط
      if (!Number.isInteger(amountCents) || amountCents <= 0) throw bad('مبلغ الحجز غير صحيح');
      if (inflight.has(bk.id)) throw new HttpError(409, 'جاري تجهيز صفحة الدفع، انتظر لحظة');
      inflight.add(bk.id);
      try {
        let pay = latestPayment(bk.id);
        if (pay && pay.status === 'pending' && pay.client_secret) return send(res, 200, { payment: payOut(pay), checkoutUrl: checkoutUrl(pay.client_secret) });   // نفس الجلسة المعلّقة
        if (pay && pay.status === 'pending') throw new HttpError(409, 'جاري تجهيز صفحة الدفع، انتظر لحظة');
        const id = newPayId(), t = now();
        db.prepare('INSERT INTO payments(id,booking_id,user_id,amount_cents,currency,status,mode,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, bk.id, user.id, amountCents, cfg.currency, 'pending', cfg.mode, t, t);
        pay = db.prepare('SELECT * FROM payments WHERE id=?').get(id);
        const stadium = db.prepare('SELECT name FROM stadiums WHERE id=?').get(bk.stadium_id), u = db.prepare('SELECT name,email,phone FROM users WHERE id=?').get(user.id);
        let it;
        try { it = await createIntention(pay, bk, stadium, u); }
        catch (e) { console.error('[الدفع]', e.message); db.prepare("UPDATE payments SET status='failed', failure_reason='gateway_error', updated_at=? WHERE id=?").run(now(), id); throw new HttpError(502, 'تعذّر الاتصال ببوابة الدفع حاليًا. حاول مرة أخرى بعد قليل'); }
        db.prepare('UPDATE payments SET intention_id=?, paymob_order_id=?, client_secret=?, updated_at=? WHERE id=?').run(String(it.id || ''), Number.isInteger(+it.intention_order_id) ? +it.intention_order_id : null, it.client_secret, now(), id);
        return send(res, 201, { payment: payOut(Object.assign(pay, { status: 'pending' })), checkoutUrl: checkoutUrl(it.client_secret) });
      } finally { inflight.delete(bk.id); }
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/payments\/booking\/(BK-[A-F0-9]+)$/))) { const b = ownBooking(user, mm[1]); return send(res, 200, detail(user, b, latestPayment(b.id))); }
    if ((mm = p.match(/^\/api\/payments\/(PAY-[A-F0-9]{8})(?:\/(refresh|cancel))?$/))) {
      let pay = db.prepare('SELECT * FROM payments WHERE id=?').get(mm[1]);
      if (!pay || (pay.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'الدفعة غير موجودة');
      if (m === 'GET' && !mm[2]) return send(res, 200, detail(user, ownBooking(user, pay.booking_id), pay));
      if (m === 'POST' && mm[2] === 'refresh') {   // يسأل Paymob مباشرة (إن كان مفعّلًا) ثم يعيد الحالة المتحقَّق منها من قاعدة البيانات
        if (limited('payref:' + user.id, 60, 600000)) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقًا');
        await inquire(pay); expireStale(); pay = db.prepare('SELECT * FROM payments WHERE id=?').get(pay.id);
        return send(res, 200, detail(user, ownBooking(user, pay.booking_id), pay));
      }
      if (m === 'POST' && mm[2] === 'cancel') {
        if (pay.status === 'pending') await inquire(pay);   // قد يكون الدفع تم فعلًا
        pay = db.prepare('SELECT * FROM payments WHERE id=?').get(pay.id);
        if (pay.status === 'paid') throw bad('تم الدفع بالفعل ولا يمكن إلغاء الدفعة');
        cancelUnpaid(user, pay.booking_id);
        pay = db.prepare('SELECT * FROM payments WHERE id=?').get(pay.id);
        return send(res, 200, detail(user, ownBooking(user, pay.booking_id), pay));
      }
    }
    throw new HttpError(404, 'غير موجود');
  }

  return {
    enabled: cfg.enabled, holdMs: cfg.holdMs, route, detail, latestPayment, expireStale, cancelUnpaid, checkoutPage,
    adminList: () => db.prepare('SELECT p.*, u.email user_email FROM payments p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC LIMIT 300').all()
      .map(p => Object.assign(payOut(p), { userEmail: p.user_email, reviewNote: p.review_note, failureReason: p.failure_reason }))
  };
};
module.exports._test = {};
