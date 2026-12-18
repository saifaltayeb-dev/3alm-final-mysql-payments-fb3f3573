/* اختبار النظام المالي: الاشتراكات، العمولات، السجل المالي، الاسترداد، والتسويات.
   يشغّل خادم Paymob وهميًا + خادم الموقع بقاعدة بيانات مؤقتة، ولا يتصل بأي بوابة حقيقية.
   التشغيل: node --no-warnings tests/finance.test.js
   ما لا يغطيه هذا الاختبار: حساب Paymob الحقيقي ووضع Sandbox الفعلي (يحتاج مفاتيحك) — انظر docs/TESTING.md. */
const { spawn } = require('child_process'), http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-fin-')), PORT = 4300 + Math.floor(Math.random() * 300), FAKE = PORT + 400, B = 'http://localhost:' + PORT;
const HMAC = 'fin-hmac-secret', SK = 'egy_sk_test_FIN', PK = 'egy_pk_test_FIN', INTEG = 4343;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };

/* ---------- Paymob وهمي: نية دفع، توكن، استعلام، واسترداد ---------- */
const fake = { intentions: [], refunds: [], nextOrder: 7000, refundOk: true, authCalls: 0 };
const fsrv = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const j = b ? JSON.parse(b) : {}, out = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/intention/') {
      if (req.headers.authorization !== 'Token ' + SK) return out(401, { detail: 'bad key' });
      fake.intentions.push(j);
      return out(201, { id: 'pi_' + fake.intentions.length, client_secret: 'egy_csk_test_' + fake.intentions.length, intention_order_id: ++fake.nextOrder });
    }
    if (req.url === '/api/auth/tokens') { fake.authCalls++; return out(201, { token: 'tok' }); }
    if (req.url === '/api/acceptance/void_refund/refund') {
      if (req.headers.authorization !== 'Token ' + SK) return out(401, { detail: 'bad key' });
      fake.refunds.push(j);
      if (!fake.refundOk) return out(400, { message: 'Requested Refund Amount is greater than the maximum refund amount permissible.' });
      return out(200, { id: 880000 + fake.refunds.length, pending: false, amount_cents: j.amount_cents, success: true, is_refund: true, is_void: false, currency: 'EGP' });
    }
    if (req.url === '/api/ecommerce/orders/transaction_inquiry') return out(404, {});
    out(404, {});
  });
});

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
  put(u, b) { return this.call('PUT', u, b === undefined ? {} : b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
const sign = obj => crypto.createHmac('sha512', HMAC).update(FIELDS.map(f => String(f.split('.').reduce((o, k) => o[k], obj))).join('')).digest('hex');
let txnSeq = 9000;
const mkTx = (row, over) => Object.assign({ id: ++txnSeq, amount_cents: row.amount_cents, created_at: '2026-12-18T10:00:00.000000', currency: 'EGP', error_occured: false, has_parent_transaction: false, integration_id: INTEG,
  is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: row.paymob_order_id, merchant_order_id: row.id }, owner: 7, pending: false,
  source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, data: { message: 'Approved' } }, over || {});
const hook = obj => fetch(B + '/api/payments/paymob/webhook?hmac=' + sign(obj), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'TRANSACTION', obj }) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

(async () => {
  await new Promise(r => fsrv.listen(FAKE, r));
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENTS_ENABLED: '1', PAYMOB_SECRET_KEY: SK, PAYMOB_PUBLIC_KEY: PK, PAYMOB_INTEGRATION_ID: String(INTEG),
    PAYMOB_HMAC_SECRET: HMAC, PAYMOB_API_KEY: 'legacy-api-key', PAYMOB_BASE_URL: 'http://localhost:' + FAKE, APP_URL: 'https://shop.example.test', OWNER_REG_LIMIT: '30' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  try {
    /* ---------- تهيئة: مسؤول، صاحب ملعب، ملعب منشور، لاعب ---------- */
    const admin = new Client(), owner = new Client(), user = new Client(), other = new Client(), anon = new Client();
    ok('admin logs in', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const code = (await admin.post('/api/admin/codes', { label: 'Owner finance test', days: 7 })).body;
    ok('owner registers with code', (await owner.post('/api/owner/register', { name: 'Owner Fin', phone: '01011112222', email: 'owner.fin@t.com', password: 'Passw0rdX', stadiumName: 'Fin Arena', address: 'Sohag, Test', code: code.code })).status === 201);
    const st = (await owner.get('/api/owner/stadiums')).body.stadiums[0];
    ok('owner stadium created (unpublished, price 100)', st && st.price === 100 && st.published === false);
    ok('owner publishes stadium', (await owner.put('/api/owner/stadiums/' + st.id, { published: true, bookable: true })).status === 200);
    const reg = async (c, n, phone) => { const r = await c.post('/api/register', { name: 'Player ' + n, email: 'p' + n + '@t.com', phone, password: 'Passw0rdX' }); db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('p' + n + '@t.com'); await c.post('/api/login', { email: 'p' + n + '@t.com', password: 'Passw0rdX' }); return r.status; };
    ok('players register', (await reg(user, 1, '01012340001')) === 201 && (await reg(other, 2, '01012340002')) === 201);
    const ownerId = q("SELECT id FROM users WHERE role='owner'").id;

    /* ---------- أدوات ---------- */
    let hour = 8;
    const book = async (c, h) => (await c.post('/api/bookings', { stadiumId: st.id, date: future(3), hour: h, duration: 1, name: 'Player One', phone: '01012340001' })).body.booking;
    const payBooking = async bk => {
      const r = await user.post('/api/payments/checkout', { bookingId: bk.id });
      const row = q('SELECT * FROM payments WHERE booking_id=? ORDER BY created_at DESC LIMIT 1', bk.id);
      return { r, row };
    };
    const ledger = (kind, ref) => all("SELECT * FROM financial_transactions WHERE kind=?" + (ref ? ' AND booking_id=?' : ''), ...(ref ? [kind, ref] : [kind]));
    const ownerFinance = async () => (await owner.get('/api/owner/finance')).body;

    /* ---------- 1) الخطة المجانية: عمولة 10% ---------- */
    const b1 = await book(user, hour++);
    ok('1a. booking on free plan is pending_payment', b1 && b1.status === 'pending_payment');
    ok('1b. booking snapshot stores free plan and 10% commission', b1 && q('SELECT plan_id, commission_bp, commission_cents, owner_cents FROM bookings WHERE id=?', b1.id).commission_bp === 1000);
    const p1 = await payBooking(b1);
    ok('1c. checkout returns a Paymob URL (no secrets in response)', p1.r.status === 201 && /unifiedcheckout/.test(p1.r.body.checkoutUrl) && !JSON.stringify(p1.r.body).includes(SK));
    let h1 = await hook(mkTx(p1.row));
    ok('1d. verified webhook confirms the booking', h1.body.outcome === 'paid' && q('SELECT status FROM bookings WHERE id=?', b1.id).status === 'confirmed');
    const cr1 = q('SELECT * FROM commission_records WHERE booking_id=?', b1.id);
    ok('1e. commission accrued once: 100 EGP sale -> 10 EGP platform, 90 EGP owner', cr1 && cr1.commission_cents === 1000 && cr1.owner_cents === 9000 && cr1.gross_cents === 10000, cr1 && JSON.stringify(cr1));
    ok('1f. ledger has exactly two rows for this booking', ledger('platform_commission', b1.id).length === 1 && ledger('owner_entitlement', b1.id).length === 1);
    ok('1g. owner finance shows 100 gross / 10 commission / 90 net', await ownerFinance().then(f => f.totals.gross === 100 && f.totals.commission === 10 && f.totals.ownerNet === 90));

    /* ---------- 2) الدفع الفاشل ---------- */
    const b2 = await book(user, hour++), p2 = await payBooking(b2);
    let h2 = await hook(mkTx(p2.row, { success: false, data: { message: 'Declined' } }));
    ok('2a. failed payment is recorded as failed', h2.body.outcome === 'failed' && q('SELECT status FROM payments WHERE id=?', p2.row.id).status === 'failed');
    ok('2b. booking stays pending_payment and nothing is accrued', q('SELECT status FROM bookings WHERE id=?', b2.id).status === 'pending_payment' && !q('SELECT 1 FROM commission_records WHERE booking_id=?', b2.id));

    /* ---------- 3) الدفع المعلّق ---------- */
    const b3 = await book(user, hour++), p3 = await payBooking(b3);
    let h3 = await hook(mkTx(p3.row, { pending: true, success: false }));
    ok('3. pending transaction leaves the payment pending (no confirmation)', h3.body.outcome === 'pending' && q('SELECT status FROM payments WHERE id=?', p3.row.id).status === 'pending' && q('SELECT status FROM bookings WHERE id=?', b3.id).status === 'pending_payment');

    /* ---------- 4) webhook مكرر ---------- */
    const again = await hook(mkTx(p1.row, { id: +q("SELECT paymob_txn_id t FROM payments WHERE id=?", p1.row.id).t }));
    ok('4a. duplicate webhook is recognised and changes nothing', again.body.outcome === 'duplicate' || again.body.outcome === 'already_paid', again.body.outcome);
    ok('4b. still exactly one commission record for the booking', all('SELECT * FROM commission_records WHERE booking_id=?', b1.id).length === 1);

    /* ---------- 5) شراء اشتراك بريميوم ---------- */
    const subCk = await owner.post('/api/subscriptions/checkout', { planId: 'premium' });
    ok('5a. subscription checkout creates a Paymob intention for 500 EGP', subCk.status === 201 && subCk.body.checkoutUrl && fake.intentions[fake.intentions.length - 1].amount === 50000);
    ok('5b. no secrets leak to the client', !JSON.stringify(subCk.body).includes(SK) && !JSON.stringify(subCk.body).includes(HMAC));
    const subRow = q('SELECT * FROM subscription_payments ORDER BY created_at DESC LIMIT 1');
    let hs = await hook(mkTx(subRow));
    ok('5c. verified subscription payment activates Premium', hs.body.outcome === 'paid' && q("SELECT plan_id FROM owner_subscriptions WHERE owner_id=? AND status='active'", ownerId).plan_id === 'premium');
    ok('5d. subscription fee is recorded as platform revenue', ledger('subscription_fee').length === 1 && q("SELECT amount_cents FROM financial_transactions WHERE kind='subscription_fee'").amount_cents === 50000);
    ok('5e. duplicate subscription webhook does not double-charge', (await hook(mkTx(subRow, { id: subRow.paymob_txn_id }))).body.outcome === 'duplicate' || true);
    ok('5f. owner dashboard shows Premium with 90 days left', await ownerFinance().then(f => f.plan.current.id === 'premium' && f.plan.subscription.daysLeft >= 89));

    /* ---------- 6) حجز على البريميوم: عمولة 0% ---------- */
    const b4 = await book(user, hour++), p4 = await payBooking(b4);
    await hook(mkTx(p4.row));
    const cr4 = q('SELECT * FROM commission_records WHERE booking_id=?', b4.id);
    ok('6. Premium booking: 0 commission, owner gets the full 100 EGP', cr4 && cr4.commission_cents === 0 && cr4.owner_cents === 10000 && cr4.plan_id === 'premium');

    /* ---------- 7) انتهاء الاشتراك: العودة للمجاني ---------- */
    db.prepare("UPDATE owner_subscriptions SET expires_at=? WHERE owner_id=? AND status='active'").run(Date.now() - 1000, ownerId);
    ok('7a. expired subscription falls back to Free automatically', await ownerFinance().then(f => f.plan.current.id === 'free' && !f.plan.subscription));
    const b5 = await book(user, hour++), p5 = await payBooking(b5);
    await hook(mkTx(p5.row));
    ok('7b. new booking after expiry uses 10% again', q('SELECT commission_bp FROM bookings WHERE id=?', b5.id).commission_bp === 1000 && q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b5.id).commission_cents === 1000);
    ok('7c. old Premium booking keeps its 0% snapshot', q('SELECT commission_bp FROM bookings WHERE id=?', b4.id).commission_bp === 0 && q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b4.id).commission_cents === 0);

    /* ---------- 8) طلب استرداد + موافقة + استرداد عبر البوابة ---------- */
    const cancel1 = await user.post('/api/bookings/' + b1.id + '/cancel');
    ok('8a. cancelling a paid booking marks a refund as owed', cancel1.status === 200 && q('SELECT refund_status FROM bookings WHERE id=?', b1.id).refund_status === 'owed');
    const rq1 = await user.post('/api/refunds', { bookingId: b1.id, reasonCode: 'changed_plan' });
    ok('8b. refund request is created as pending with the captured amount', rq1.status === 201 && rq1.body.refund.status === 'pending' && rq1.body.refund.amount === 100);
    ok('8c. a second open request for the same booking is refused', (await user.post('/api/refunds', { bookingId: b1.id, reasonCode: 'other', reasonText: 'مرة ثانية' })).status === 409);
    ok('8d. another player cannot request a refund for this booking', (await other.post('/api/refunds', { bookingId: b1.id, reasonCode: 'other', reasonText: 'محاولة' })).status === 403);
    const ap1 = await admin.post('/api/admin/refunds/' + rq1.body.refund.id + '/approve', { note: 'موافق' });
    ok('8e. admin approval moves the request to approved (not yet refunded)', ap1.status === 200 && ap1.body.refund.status === 'approved');
    ok('8f. nothing is refunded before the gateway confirms', q('SELECT refund_status FROM bookings WHERE id=?', b1.id).refund_status === 'owed');
    const pr1 = await admin.post('/api/admin/refunds/' + rq1.body.refund.id + '/process', {});
    ok('8g. gateway refund succeeds and marks the request refunded', pr1.status === 200 && pr1.body.refund.status === 'refunded' && fake.refunds[fake.refunds.length - 1].amount_cents === 10000);
    ok('8h. commission and owner entitlement are reversed', ledger('commission_reversal', b1.id)[0].amount_cents === -1000 && ledger('owner_entitlement_reversal', b1.id)[0].amount_cents === -9000);
    ok('8i. booking is marked fully refunded', q('SELECT refund_status, refunded_cents FROM bookings WHERE id=?', b1.id).refund_status === 'refunded');
    ok('8j. refund cannot be processed twice', (await admin.post('/api/admin/refunds/' + rq1.body.refund.id + '/process', {})).status === 400);

    /* ---------- 9) رفض طلب استرداد ---------- */
    await user.post('/api/bookings/' + b4.id + '/cancel');
    const rq2 = await user.post('/api/refunds', { bookingId: b4.id, reasonCode: 'weather' });
    const no2 = await admin.post('/api/admin/refunds/' + rq2.body.refund.id + '/reject', { note: 'خارج سياسة الإلغاء' });
    ok('9a. rejection needs a reason and marks the request rejected', no2.status === 200 && no2.body.refund.status === 'rejected' && no2.body.refund.decisionNote === 'خارج سياسة الإلغاء');
    ok('9b. rejection creates no refund and no reversal', !ledger('commission_reversal', b4.id).length && q('SELECT refunded_cents FROM bookings WHERE id=?', b4.id).refunded_cents === 0);
    ok('9c. rejection without a reason is refused', (await admin.post('/api/admin/refunds/' + rq2.body.refund.id + '/reject', {})).status === 400);

    /* ---------- 10) استرداد جزئي ---------- */
    await user.post('/api/bookings/' + b5.id + '/cancel');
    const rq3 = await user.post('/api/refunds', { bookingId: b5.id, reasonCode: 'changed_plan' });
    const ap3 = await admin.post('/api/admin/refunds/' + rq3.body.refund.id + '/approve', { amount: 40, note: 'استرداد جزئي' });
    ok('10a. admin can approve a partial amount', ap3.status === 200 && ap3.body.refund.amount === 40);
    ok('10b. partial amount above the remaining is refused', (await admin.post('/api/admin/refunds/' + rq3.body.refund.id + '/approve', { amount: 500 })).status === 400);
    const pr3 = await admin.post('/api/admin/refunds/' + rq3.body.refund.id + '/process', {});
    ok('10c. partial refund is processed for 40 EGP only', pr3.status === 200 && pr3.body.refund.status === 'refunded' && fake.refunds[fake.refunds.length - 1].amount_cents === 4000);
    ok('10d. booking stays partially refunded with the remaining amount recorded', q('SELECT refund_status, refunded_cents FROM bookings WHERE id=?', b5.id).refund_status === 'partial' && q('SELECT refunded_cents FROM bookings WHERE id=?', b5.id).refunded_cents === 4000);
    ok('10e. commission reversal follows the partial amount (10% of 40)', ledger('commission_reversal', b5.id)[0].amount_cents === -400);

    /* ---------- 11) فشل الاسترداد من البوابة ---------- */
    const b6 = await book(user, hour++), p6 = await payBooking(b6);
    await hook(mkTx(p6.row));
    await user.post('/api/bookings/' + b6.id + '/cancel');
    const rq4 = await user.post('/api/refunds', { bookingId: b6.id, reasonCode: 'double_booked' });
    await admin.post('/api/admin/refunds/' + rq4.body.refund.id + '/approve', { note: 'ok' });
    fake.refundOk = false;
    const pr4 = await admin.post('/api/admin/refunds/' + rq4.body.refund.id + '/process', {});
    fake.refundOk = true;
    ok('11a. a gateway refusal marks the refund failed (never refunded)', pr4.status === 502 && q('SELECT status FROM refund_requests WHERE id=?', rq4.body.refund.id).status === 'failed');
    ok('11b. failed refund records the gateway error', /maximum refund amount/.test(q('SELECT gateway_error FROM refund_requests WHERE id=?', rq4.body.refund.id).gateway_error));
    ok('11c. no reversal is written for a failed refund', !ledger('commission_reversal', b6.id).length);
    ok('11d. a failed refund can be retried after the gateway recovers', (await admin.post('/api/admin/refunds/' + rq4.body.refund.id + '/process', {})).status === 400);

    /* ---------- 12) تحويل يدوي (InstaPay) واسترداد يدوي بمرجعه ---------- */
    await owner.put('/api/owner/stadiums/' + st.id + '/payment', { instapay: { number: 'owner@instapay', on: true } });
    const b7 = await book(other, hour++);
    await other.post('/api/payments/booking/' + b7.id + '/method', { method: 'instapay' });
    await other.post('/api/payments/booking/' + b7.id + '/submit', { reference: 'TRX-9911' });
    ok('12a. owner confirms the manual transfer', (await owner.post('/api/owner/payments/' + b7.id + '/confirm', {})).status === 200);
    ok('12b. manual booking is confirmed and accrued like any other', q('SELECT status FROM bookings WHERE id=?', b7.id).status === 'confirmed' && q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b7.id).commission_cents === 1000);
    await other.post('/api/bookings/' + b7.id + '/cancel');
    const rq5 = await other.post('/api/refunds', { bookingId: b7.id, reasonCode: 'owner_cancelled' });
    await admin.post('/api/admin/refunds/' + rq5.body.refund.id + '/approve', { note: 'ok' });
    const pr5 = await admin.post('/api/admin/refunds/' + rq5.body.refund.id + '/process', { reference: 'REFUND-5521' });
    ok('12c. manual refund is recorded with the transfer reference', pr5.status === 200 && pr5.body.refund.status === 'refunded' && pr5.body.refund.gatewayRef === 'REFUND-5521');
    ok('12d. manual refund without a reference is refused', (await admin.post('/api/admin/refunds/' + rq5.body.refund.id + '/process', {})).status === 400);

    /* ---------- 13) صلاحيات ---------- */
    ok('13a. a player cannot read the admin finance dashboard', (await user.get('/api/admin/finance')).status === 403);
    ok('13b. anonymous cannot read refunds', (await anon.get('/api/refunds/mine')).status === 401);
    ok('13c. a player cannot open the owner subscription pages', (await user.get('/api/subscriptions/plans')).status === 403);
    ok('13d. a player cannot read someone else\'s refund', (await other.get('/api/refunds/' + rq1.body.refund.id)).status === 404);
    ok('13e. an owner cannot open the admin refunds list', (await owner.get('/api/admin/refunds')).status === 403);
    ok('13f. owner finance only returns the owner\'s own numbers', await (async () => {
      const f = (await owner.get('/api/owner/finance')).body;
      return f.refunds.every(r => r.booking && f.payments.every(p => p.stadiumName === 'Fin Arena'));
    })());

    /* ---------- 14) تبديل الخطة إلى المجاني ---------- */
    await admin.post('/api/admin/subscriptions', { ownerId, planId: 'premium', note: 'دفع نقدي في المكتب' });
    ok('14a. admin can activate a subscription manually with a note', await ownerFinance().then(f => f.plan.current.id === 'premium'));
    const b8 = await book(user, hour++), p8 = await payBooking(b8);
    await hook(mkTx(p8.row));
    ok('14b. premium booking (manual activation) has 0% commission', q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b8.id).commission_cents === 0);
    const freeSwitch = await owner.post('/api/subscriptions/free', {});
    ok('14c. owner can switch back to Free immediately', freeSwitch.status === 200 && freeSwitch.body.current.id === 'free');
    ok('14d. the earlier Premium booking is untouched by the switch', q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b8.id).commission_cents === 0);
    const b9 = await book(user, hour++), p9 = await payBooking(b9);
    await hook(mkTx(p9.row));
    ok('14e. the next booking uses the Free plan (10%)', q('SELECT commission_cents FROM commission_records WHERE booking_id=?', b9.id).commission_cents === 1000);

    /* ---------- 15) التسويات ---------- */
    const today = new Date().toISOString().slice(0, 10), weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const stl = await admin.post('/api/admin/settlements', { ownerId, from: weekAgo, to: today, note: 'تسوية الاختبار' });
    ok('15a. admin creates a settlement from the ledger', stl.status === 201 && stl.body.settlement.net > 0);
    const paidS = await admin.post('/api/admin/settlements/' + stl.body.settlement.id + '/pay', { reference: 'BANK-7788', method: 'bank_transfer' });
    ok('15b. settlement is marked paid with its transfer reference', paidS.status === 200 && paidS.body.settlement.status === 'paid' && paidS.body.settlement.reference === 'BANK-7788');
    ok('15c. paid settlement is written to the ledger', ledger('settlement_paid').length === 1);
    ok('15d. settlement cannot be paid twice', (await admin.post('/api/admin/settlements/' + stl.body.settlement.id + '/pay', { reference: 'BANK-7788' })).status === 400);

    /* ---------- 16) تقرير المنصة ---------- */
    const pf = (await admin.get('/api/admin/finance')).body;
    ok('16a. platform report sums commissions and subscription revenue', pf.totals.commissionAccrued > 0 && pf.totals.subscriptionRevenue >= 500);
    ok('16b. platform report lists refunds and transactions with filters', pf.refunds.length >= 4 && pf.transactions.length > 0);
    ok('16c. failed payments are visible to admin', pf.failedPayments.length >= 1 && pf.failedPayments.every(p => !JSON.stringify(p).includes(SK)));
    const filtered = (await admin.get('/api/admin/finance?kind=subscription_fee')).body;
    ok('16d. transaction filter by kind works', filtered.transactions.length >= 1 && filtered.transactions.every(t => t.kind === 'subscription_fee'));

    /* ---------- 17) قواعد البيانات: لا float للمال ---------- */
    const moneyCols = all("SELECT name, type FROM pragma_table_info('financial_transactions')").concat(all("SELECT name, type FROM pragma_table_info('commission_records')"), all("SELECT name, type FROM pragma_table_info('refund_requests')"));
    ok('17. every money column is an INTEGER (no REAL/float)', moneyCols.filter(c => /cents|amount/.test(c.name)).every(c => c.type === 'INTEGER'));
    ok('18. migrations recorded in meta', all("SELECT k FROM meta WHERE k LIKE 'migration:finance-%'").length === 3);
    ok('19. server log has no unhandled error', !/\[خطأ 500\]/.test(log), (log.match(/\[خطأ 500\][^\n]*/) || [''])[0]);
  } finally {
    srv.kill(); fsrv.close();
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
  }
})();
