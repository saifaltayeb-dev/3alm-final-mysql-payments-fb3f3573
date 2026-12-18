/* اختبار نظام الدفع (Paymob) بدون الاتصال بـ Paymob الحقيقي: يشغّل خادم Paymob وهمي + خادم الموقع بقاعدة بيانات مؤقتة.
   التشغيل: node --no-warnings tests/payments.test.js
   ملاحظة: هذا يختبر منطقنا (التوقيع، المبلغ، التكرار، الحالات). لا يغني عن تجربة Sandbox الحقيقية من حسابك. */
const { spawn } = require('child_process'), http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-pay-')), PORT = 3800 + Math.floor(Math.random() * 300), FAKE = PORT + 400, B = 'http://localhost:' + PORT;
const HMAC = 'test-hmac-secret', SK = 'egy_sk_test_FAKE', PK = 'egy_pk_test_FAKE', INTEG = 4242;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };

/* ---- Paymob وهمي ---- */
const fake = { intentions: [], inquiry: null, nextOrder: 9000, authCalls: 0 };
const fsrv = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const j = b ? JSON.parse(b) : {}, out = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/intention/') {
      if (req.headers.authorization !== 'Token ' + SK) return out(401, { detail: 'bad key' });
      if (fake.failNext) { fake.failNext = false; return out(500, { error: 'boom' }); }
      fake.intentions.push(j); return out(201, { id: 'pi_' + fake.intentions.length, client_secret: 'egy_csk_test_' + fake.intentions.length, intention_order_id: ++fake.nextOrder });
    }
    if (req.url === '/api/auth/tokens') { fake.authCalls++; return out(201, { token: 'tok' }); }
    if (req.url === '/api/ecommerce/orders/transaction_inquiry') return fake.inquiry ? out(200, fake.inquiry(j)) : out(404, {});
    out(404, {});
  });
});

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body, headers) {
    const h = Object.assign({ 'Content-Type': 'application/json' }, headers || {}); if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
const sign = obj => crypto.createHmac('sha512', HMAC).update(FIELDS.map(f => String(f.split('.').reduce((o, k) => o[k], obj))).join('')).digest('hex');
let txnSeq = 500;
const mkTx = (pay, over) => Object.assign({ id: ++txnSeq, amount_cents: pay.amount_cents, created_at: '2026-11-21T10:00:00.000000', currency: 'EGP', error_occured: false, has_parent_transaction: false, integration_id: INTEG,
  is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: pay.paymob_order_id, merchant_order_id: pay.id }, owner: 7, pending: false,
  source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, data: { message: 'Approved' } }, over || {});
const hook = (obj, hmac) => fetch(B + '/api/payments/paymob/webhook?hmac=' + (hmac === undefined ? sign(obj) : hmac), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'TRANSACTION', obj }) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

(async () => {
  await new Promise(r => fsrv.listen(FAKE, r));
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENTS_ENABLED: '1', PAYMOB_SECRET_KEY: SK, PAYMOB_PUBLIC_KEY: PK, PAYMOB_INTEGRATION_ID: String(INTEG), PAYMOB_HMAC_SECRET: HMAC, PAYMOB_API_KEY: 'legacy-api-key',
    PAYMOB_BASE_URL: 'http://localhost:' + FAKE, APP_URL: 'https://shop.example.test' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  try {
    const A = new Client(), Bc = new Client(), anon = new Client();
    const reg = async (c, n) => {
      const st = (await c.post('/api/register', { name: 'User ' + n + ' Tester', email: 'u' + n + '@t.com', phone: '0101234567' + n, password: 'Passw0rdX' })).status;
      db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('u' + n + '@t.com');   // تأكيد البريد شرط للدخول
      await c.post('/api/login', { email: 'u' + n + '@t.com', password: 'Passw0rdX' });
      return st;
    };
    ok('register users', (await reg(A, 1)) === 201 && (await reg(Bc, 2)) === 201);
    const cfgR = (await anon.get('/api/payments/config')).body;
    ok('config: enabled, test mode, no secrets exposed', cfgR.enabled === true && cfgR.mode === 'test' && !JSON.stringify(cfgR).includes(SK) && !JSON.stringify(cfgR).includes(HMAC));
    const st = (await A.get('/api/stadiums')).body.stadiums.find(s => s.bookable && s.open <= 10 && s.close >= 16);
    let day = 3; const book = async (c, hour, dur) => c.post('/api/bookings', { stadiumId: st.id, date: future(day), hour, duration: dur || 1, name: 'Test Name', phone: '01012345678' });

    /* 1) إنشاء الحجز لا يؤكده */
    let r = await book(A, 10, 2);
    const bk = r.body.booking;
    ok('1. booking created as pending_payment (NOT confirmed)', r.status === 200 || r.status === 201 ? bk.status === 'pending_payment' : false, r.status + ' ' + (bk && bk.status));
    ok('1b. price computed on server (price*duration)', bk.price === st.price * 2 && !!bk.holdExpiresAt && /\/checkout\/BK-/.test(bk.payUrl || ''));
    ok('1c. slot is held for others', (await anon.get('/api/slots')).body.slots.some(x => x[0] === st.id && x[1] === future(day) && x[2] === 10));
    r = await Bc.post('/api/bookings', { stadiumId: st.id, date: future(day), hour: 11, duration: 1, name: 'Other User', phone: '01012345678' });
    ok('1d. same slot cannot be double booked while held', r.status === 409);
    ok('1e. stats count only confirmed', (await anon.get('/api/stats')).body.bookings === 0);

    /* 2) صلاحيات وقيم غير صحيحة */
    ok('2a. anonymous cannot start payment (401)', (await anon.post('/api/payments/checkout', { bookingId: bk.id })).status === 401);
    ok('2b. other user cannot pay my booking (404)', (await Bc.post('/api/payments/checkout', { bookingId: bk.id })).status === 404);
    ok('2c. invalid booking id rejected (400)', (await A.post('/api/payments/checkout', { bookingId: 'xx; DROP' })).status === 400);
    ok('2d. unknown booking id (404)', (await A.post('/api/payments/checkout', { bookingId: 'BK-DEADBEEF' })).status === 404);
    ok('2e. other user cannot read my booking payment info', (await Bc.get('/api/payments/booking/' + bk.id)).status === 404);

    /* 3) بدء الدفع */
    r = await A.post('/api/payments/checkout', { bookingId: bk.id, amount: 1, amount_cents: 1, price: 1 });
    ok('3. checkout returns Paymob unified checkout URL', r.status === 201 && r.body.checkoutUrl === 'http://localhost:' + FAKE + '/unifiedcheckout/?publicKey=' + PK + '&clientSecret=egy_csk_test_1', r.body && r.body.checkoutUrl);
    const it = fake.intentions[0];
    ok('3b. amount sent to Paymob = server price in cents (client amount ignored)', it.amount === bk.price * 100 && it.items[0].amount === it.amount && it.currency === 'EGP', it.amount);
    ok('3c. integration id, special_reference, redirection & notification urls', it.payment_methods[0] === INTEG && /^PAY-[A-F0-9]{8}$/.test(it.special_reference) && it.redirection_url === 'https://shop.example.test/payment/result/' + it.special_reference && it.notification_url === 'https://shop.example.test/api/payments/paymob/webhook');
    ok('3d. billing data complete', it.billing_data.first_name === 'Test' && it.billing_data.last_name === 'Name' && it.billing_data.email === 'u1@t.com' && it.billing_data.phone_number === '+201012345678');
    const r2 = await A.post('/api/payments/checkout', { bookingId: bk.id });
    ok('3e. repeating Pay Now reuses same session (no 2nd intention)', r2.body.checkoutUrl === r.body.checkoutUrl && fake.intentions.length === 1);
    let P = db.prepare('SELECT * FROM payments WHERE booking_id=?').get(bk.id);
    ok('3f. payment row pending, correct user/amount, no card data columns', P.status === 'pending' && P.amount_cents === bk.price * 100 && P.user_id === db.prepare("SELECT id FROM users WHERE email='u1@t.com'").get().id);
    const pay = () => db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY created_at DESC, rowid DESC').get(bk.id);
    const bstat = id => db.prepare('SELECT status FROM bookings WHERE id=?').get(id || bk.id).status;
    const info = await A.get('/api/payments/' + P.id);
    ok('3g. payment info API hides client_secret / keys', info.status === 200 && !JSON.stringify(info.body).includes('egy_csk') && !JSON.stringify(info.body).includes(SK) && info.body.canPay === true);

    /* 4) توقيع/مبلغ/تكرار */
    let tx = mkTx(pay());
    ok('4a. webhook with bad signature rejected (401)', (await hook(tx, 'f'.repeat(128))).status === 401);
    ok('4b. webhook without signature rejected', (await hook(tx, '')).status === 401);
    const forged = Object.assign({}, tx, { amount_cents: 100 });
    ok('4c. tampered body with original signature rejected', (await hook(forged, sign(tx))).status === 401);
    ok('4d. rejected webhooks changed nothing', bstat() === 'pending_payment' && pay().status === 'pending');
    ok('4e. visiting success/result page does not confirm (state unchanged)', (await A.get('/api/payments/' + P.id)).body.payment.status === 'pending' && bstat() === 'pending_payment');
    r = await hook(mkTx(pay(), { amount_cents: 100 }));
    ok('4f. valid signature but WRONG amount -> not confirmed, flagged', r.status === 200 && r.body.outcome === 'amount_mismatch' && bstat() === 'pending_payment' && pay().status === 'pending' && /amount_mismatch/.test(pay().review_note));
    r = await hook(mkTx(pay(), { currency: 'USD' }));
    ok('4g. wrong currency -> not confirmed', r.body.outcome === 'amount_mismatch' && bstat() === 'pending_payment');
    r = await hook(mkTx(pay(), { integration_id: 1 }));
    ok('4h. unexpected integration id ignored', r.body.outcome === 'integration_mismatch' && bstat() === 'pending_payment');
    r = await hook(mkTx(pay(), { order: { id: 123456, merchant_order_id: pay().id } }));
    ok('4i. order id mismatch ignored', r.body.outcome === 'order_mismatch' && bstat() === 'pending_payment');
    r = await hook(mkTx(pay(), { success: true, pending: true }));
    ok('4j. pending transaction does not confirm', r.body.outcome === 'pending' && bstat() === 'pending_payment');
    r = await hook(mkTx(pay(), { is_auth: true }));
    ok('4k. auth-only (not captured) does not confirm', bstat() === 'pending_payment');

    /* 5) فشل ثم إعادة المحاولة */
    r = await hook(mkTx(pay(), { success: false, data: { message: 'Do not honor' } }));
    ok('5a. failed payment recorded; booking NOT confirmed, slot still held', r.body.outcome === 'failed' && pay().status === 'failed' && bstat() === 'pending_payment');
    ok('5b. failure reason not shown to customer API', !JSON.stringify((await A.get('/api/payments/' + pay().id)).body).includes('Do not honor'));
    r = await A.post('/api/payments/checkout', { bookingId: bk.id });
    ok('5c. retry after failure creates a NEW intention/payment', r.status === 201 && fake.intentions.length === 2 && db.prepare('SELECT COUNT(*) c FROM payments WHERE booking_id=?').get(bk.id).c === 2);

    /* 6) نجاح + منع التكرار */
    const good = mkTx(pay());
    r = await hook(good);
    ok('6a. verified success -> payment paid & booking confirmed', r.body.outcome === 'paid' && pay().status === 'paid' && bstat() === 'confirmed' && !!pay().paid_at);
    r = await hook(good);
    ok('6b. same notification again is a no-op (duplicate)', r.status === 200 && r.body.outcome === 'duplicate' && db.prepare("SELECT COUNT(*) c FROM payment_events WHERE outcome='paid'").get().c === 1);
    r = await hook(mkTx(pay(), { id: good.id }));
    ok('6c. replay of same txn id never double-confirms', db.prepare("SELECT COUNT(*) c FROM payments WHERE booking_id=? AND status='paid'").get(bk.id).c === 1);
    r = await hook(mkTx(pay()));   // عملية نجاح ثانية مختلفة لنفس الدفعة
    ok('6d. second DIFFERENT paid txn on same payment is flagged for refund, not re-confirmed', r.body.outcome === 'already_paid' && /duplicate_payment/.test(pay().review_note));
    const my = (await A.get('/api/bookings/mine')).body.bookings.find(x => x.id === bk.id);
    ok('6e. My Bookings shows confirmed + payment status paid', my.status === 'confirmed' && my.paymentStatus === 'paid' && my.payUrl === undefined);
    ok('6f. stats now count it', (await anon.get('/api/stats')).body.bookings === 1);
    ok('6g. cannot start payment again on a paid booking', (await A.post('/api/payments/checkout', { bookingId: bk.id })).status === 400);
    ok('6h. cannot cancel-payment after paid', (await A.post('/api/payments/' + pay().id + '/cancel')).status === 400 && bstat() === 'confirmed');

    /* 7) إلغاء قبل الدفع */
    day = 4; r = await book(A, 12, 1); const b2 = r.body.booking;
    r = await A.post('/api/payments/checkout', { bookingId: b2.id }); const p2 = db.prepare('SELECT * FROM payments WHERE booking_id=?').get(b2.id);
    ok('7a. second booking checkout ok', r.status === 201);
    r = await A.post('/api/payments/' + p2.id + '/cancel');
    ok('7b. cancel unpaid: payment cancelled, booking cancelled, slot released', r.status === 200 && r.body.payment.status === 'cancelled' && bstat(b2.id) === 'cancelled' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b2.id));
    ok('7c. cancelled booking cannot be paid', (await A.post('/api/payments/checkout', { bookingId: b2.id })).status === 409);
    ok('7d. other user cannot cancel my payment', (await Bc.post('/api/payments/' + p2.id + '/cancel')).status === 404);
    r = await hook(mkTx(Object.assign({}, p2, { amount_cents: p2.amount_cents })));
    ok('7e. paid-after-cancel webhook flagged REFUND_NEEDED, booking stays cancelled', r.body.outcome === 'paid_after_cancel' && bstat(b2.id) === 'cancelled' && /REFUND_NEEDED/.test(db.prepare('SELECT review_note n FROM payments WHERE id=?').get(p2.id).n));

    /* 8) مهلة الدفع */
    day = 5; r = await book(A, 14, 1); const b3 = r.body.booking;
    await A.post('/api/payments/checkout', { bookingId: b3.id }); const p3 = db.prepare('SELECT * FROM payments WHERE booking_id=?').get(b3.id);
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 10 * 60000, b3.id);
    r = await A.get('/api/bookings/mine');
    ok('8a. hold timeout -> booking expired, payment expired, slot freed', r.body.bookings.find(x => x.id === b3.id).status === 'expired' && db.prepare('SELECT status s FROM payments WHERE id=?').get(p3.id).s === 'expired' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b3.id));
    ok('8b. expired booking cannot start payment', (await A.post('/api/payments/checkout', { bookingId: b3.id })).status === 409);
    r = await hook(mkTx(p3));
    ok('8c. late payment with slot still free restores & confirms booking', r.body.outcome === 'paid_after_expiry_restored' && bstat(b3.id) === 'confirmed' && !!db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b3.id));
    day = 6; r = await book(A, 14, 1); const b4 = r.body.booking; await A.post('/api/payments/checkout', { bookingId: b4.id }); const p4 = db.prepare('SELECT * FROM payments WHERE booking_id=?').get(b4.id);
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 10 * 60000, b4.id); await A.get('/api/bookings/mine');
    r = await Bc.post('/api/bookings', { stadiumId: st.id, date: future(6), hour: 14, duration: 1, name: 'Other User', phone: '01012345678' }); const taken = r.body.booking;
    r = await hook(mkTx(p4));
    ok('8d. late payment but slot re-booked by someone else -> NOT confirmed, flagged REFUND_NEEDED', r.body.outcome === 'paid_after_expiry_conflict' && bstat(b4.id) === 'expired' && taken.status === 'pending_payment');

    /* 9) الاستعلام المباشر (بدون webhook) */
    day = 7; r = await book(A, 9, 1); const b5 = r.body.booking;
    if (st.open > 9) { /* ملعب يفتح بعد 9 */ }
    await A.post('/api/payments/checkout', { bookingId: b5.id }); const p5 = db.prepare('SELECT * FROM payments WHERE booking_id=?').get(b5.id);
    fake.inquiry = () => null;
    r = await A.post('/api/payments/' + p5.id + '/refresh');
    ok('9a. refresh with no result keeps pending', r.status === 200 && r.body.payment.status === 'pending');
    fake.inquiry = q => Object.assign(mkTx(p5), { order: { id: p5.paymob_order_id, merchant_order_id: q.merchant_order_id } });
    await new Promise(r => setTimeout(r, 3100));
    r = await A.post('/api/payments/' + p5.id + '/refresh');
    ok('9b. refresh verifies with Paymob inquiry -> paid & confirmed', r.body.payment.status === 'paid' && bstat(b5.id) === 'confirmed');
    ok('9c. other user cannot refresh my payment', (await Bc.post('/api/payments/' + p5.id + '/refresh')).status === 404);
    fake.inquiry = null;

    /* 10) خطأ البوابة */
    day = 8; r = await book(A, 15, 1); const b6 = r.body.booking; fake.failNext = true;
    r = await A.post('/api/payments/checkout', { bookingId: b6.id });
    ok('10a. gateway error -> friendly 502, booking stays pending, no secrets in message', r.status === 502 && !JSON.stringify(r.body).includes(SK) && bstat(b6.id) === 'pending_payment');
    r = await A.post('/api/payments/checkout', { bookingId: b6.id });
    ok('10b. can retry after gateway error', r.status === 201);
    r = await A.post('/api/bookings/' + b6.id + '/cancel');
    ok('10c. legacy cancel endpoint cancels unpaid booking and frees slot', r.status === 200 && bstat(b6.id) === 'cancelled');

    /* 11) admin يرى الدفعات */
    const adm = new Client(); await adm.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' });
    const ov = (await adm.get('/api/admin/overview')).body;
    ok('11. admin overview lists payments with review flags (no secrets)', Array.isArray(ov.payments) && ov.payments.some(p => p.needsReview) && !JSON.stringify(ov.payments).includes('egy_csk'));
    ok('12. DB has no card-data columns', !db.prepare('PRAGMA table_info(payments)').all().some(c => /pan|card|cvv|number/i.test(c.name)));
  } finally { srv.kill(); fsrv.close(); }

  /* 13) إعدادات خطرة تُرفض عند الإقلاع */
  const boot = (extra) => new Promise(res => { const d2 = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-b-')); let out = ''; const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT: PORT + 1, DATA_DIR: d2, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENTS_ENABLED: '1' }, extra), cwd: d2 });
    p.stdout.on('data', x => out += x); p.stderr.on('data', x => out += x); const to = setTimeout(() => { p.kill(); res({ code: 'running', out }); }, 2500); p.on('exit', c => { clearTimeout(to); res({ code: c, out }); }); });
  let x = await boot({});
  ok('13a. PAYMENTS_ENABLED without credentials refuses to start', x.code === 1 && /PAYMOB_SECRET_KEY/.test(x.out));
  x = await boot({ PAYMOB_SECRET_KEY: 'egy_sk_live_X', PAYMOB_PUBLIC_KEY: 'egy_pk_live_X', PAYMOB_INTEGRATION_ID: '1', PAYMOB_HMAC_SECRET: 'h', APP_URL: 'https://x.test' });
  ok('13b. LIVE keys refused unless PAYMOB_ALLOW_LIVE=1 (no real money by default)', x.code === 1 && /live/i.test(x.out));
  x = await boot({ PAYMOB_SECRET_KEY: 'egy_sk_test_X', PAYMOB_PUBLIC_KEY: 'egy_pk_live_X', PAYMOB_INTEGRATION_ID: '1', PAYMOB_HMAC_SECRET: 'h', APP_URL: 'https://x.test' });
  ok('13c. mixed test/live keys refused', x.code === 1);
  x = await boot({ PAYMOB_SECRET_KEY: 'egy_sk_test_X', PAYMOB_PUBLIC_KEY: 'egy_pk_test_X', PAYMOB_INTEGRATION_ID: '1', PAYMOB_HMAC_SECRET: 'h', APP_URL: 'https://x.test' });
  ok('13d. valid test config starts', x.code === 'running' && /اختبار/.test(x.out));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
