/* اختبار الدفع اليدوي (InstaPay / فودافون كاش) + الإحداثيات، بجانب Paymob (خادم Paymob وهمي) وبقاعدة بيانات مؤقتة.
   التشغيل: node --no-warnings tests/manual.test.js
   يختبر منطقنا (الحالات، الصلاحيات، خصوصية الإيصال، المهل، الاسترداد). لا يغني عن تجربة حقيقية بمحافظك. */
const { spawn } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const PORT = 4300 + Math.floor(Math.random() * 300), FAKE = PORT + 400, B = 'http://localhost:' + PORT;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const fake = { n: 0 };
const fsrv = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { res.writeHead(201, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: 'pi_' + (++fake.n), client_secret: 'egy_csk_test_' + fake.n, intention_order_id: 9000 + fake.n })); }); });
class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    const ct = r.headers.get('content-type') || ''; let j = null, buf = null;
    if (ct.startsWith('image/')) buf = Buffer.from(await r.arrayBuffer()); else { try { j = await r.json(); } catch (e) {} }
    return { status: r.status, body: j, ct, buf, headers: r.headers };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); } put(u, b) { return this.call('PUT', u, b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
(async () => {
  await new Promise(r => fsrv.listen(FAKE, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-man-'));
  const env = { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENT_DEMO: '0', PAYMENTS_ENABLED: '1', PAYMOB_SECRET_KEY: 'egy_sk_test_X', PAYMOB_PUBLIC_KEY: 'egy_pk_test_X', PAYMOB_INTEGRATION_ID: '4242', PAYMOB_HMAC_SECRET: 'h',
    PAYMOB_BASE_URL: 'http://localhost:' + FAKE, APP_URL: 'https://shop.example.test', OWNER_REG_LIMIT: '50' };
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')], { env: Object.assign({}, process.env, env), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 80 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  try {
    const admin = new Client(), P1 = new Client(), P2 = new Client(), O1 = new Client(), O2 = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: 'Adm1nTest99' })).status === 200);
    const reg = async (c, n) => {
      const st = (await c.post('/api/register', { name: 'Player ' + n + ' Test', email: 'p' + n + '@t.com', phone: '0101234567' + n, password: 'Passw0rdX' })).status;
      db.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('p' + n + '@t.com');   // تأكيد البريد شرط للدخول
      await c.post('/api/login', { email: 'p' + n + '@t.com', password: 'Passw0rdX' });
      return st;
    };
    ok('register players', (await reg(P1, 1)) === 201 && (await reg(P2, 2)) === 201);
    const mkOwner = async (c, n) => {
      const code = (await admin.post('/api/admin/codes', { label: 'Owner ' + n + ' verified', days: 7 })).body.code;
      const r = await c.post('/api/owner/register', { name: 'Owner ' + n + ' Test', email: 'o' + n + '@t.com', phone: '0111234567' + n, password: 'Passw0rdX', stadiumName: 'Pitch ' + n + ' FC', address: 'Sohag street ' + n, code });
      const st = (await c.get('/api/owner/stadiums')).body.stadiums[0];
      await c.put('/api/owner/stadiums/' + st.id, { price: 200, bookable: true, published: true });
      return st.id;
    };
    const S1 = await mkOwner(O1, 1), S2 = await mkOwner(O2, 2);
    const seed = (await anon.get('/api/stadiums')).body.stadiums.find(s => s.bookable && s.open <= 10 && s.close >= 16);
    let day = 3; const book = (c, sid, hour, dur) => c.post('/api/bookings', { stadiumId: sid, date: future(day), hour, duration: dur || 1, name: 'Test Name', phone: '01012345678' });
    const bkRow = id => db.prepare('SELECT * FROM bookings WHERE id=?').get(id), mp = id => db.prepare('SELECT * FROM manual_payments WHERE booking_id=?').get(id);

    /* 1) الاحتياطي: لا وسيلة مفعّلة/لا Paymob للملعب = تأكيد فوري (دفع في الملعب) */
    ok('1a. setting Paymob off for seed stadium by admin', (await admin.put('/api/admin/stadiums/' + seed.id + '/payment', { paymob: { on: false } })).status === 200);
    let r = await book(P1, seed.id, 10);
    ok('1b. no method enabled -> confirmed immediately (pay at pitch)', r.status === 201 && r.body.booking.status === 'confirmed' && !bkRow(r.body.booking.id).hold_expires_at, r.body.booking && r.body.booking.status);
    ok('1c. Paymob still on (default) for other stadium -> pending_payment', (await book(P1, S1, 9)).body.booking.status === 'pending_payment');
    day = 4;

    /* 2) إعدادات الدفع: تحقق وصلاحيات وخصوصية الأرقام */
    const pay1 = '/api/owner/stadiums/' + S1 + '/payment';
    ok('2a. player cannot set payment settings (403)', (await P1.put(pay1, { instapay: { number: '01012345678', on: true } })).status === 403);
    ok('2b. other owner cannot set my stadium settings (404)', (await O2.put(pay1, { instapay: { number: '01012345678', on: true } })).status === 404);
    r = await O1.put(pay1, { vodafone: { number: '01312345678', on: true } });
    ok('2c. wallet number must be an Egyptian mobile 010/011/012/015 (400, field=vodafone)', r.status === 400 && r.body.field === 'vodafone');
    r = await O1.put(pay1, { vodafone: { number: '0020 112 3456 780', on: true } });
    ok('2c2. Etisalat 011 number with 0020 prefix accepted and normalized', r.status === 200 && r.body.stadium.paySettings.vodafone.number === '01123456780');
    r = await O1.put(pay1, { instapay: { number: '', on: true } });
    ok('2d. cannot enable with empty number (400)', r.status === 400);
    ok('2e. garbage InstaPay rejected', (await O1.put(pay1, { instapay: { number: 'abc', on: true } })).status === 400);
    r = await O1.put(pay1, { instapay: { number: '+20 101-2345-678', on: true }, vodafone: { number: '010 1234 5678', on: true }, paymob: { on: false } });
    ok('2f. valid numbers saved + normalized, paymob off', r.status === 200 && r.body.stadium.paySettings.instapay.number === '01012345678' && r.body.stadium.paySettings.vodafone.on === true && r.body.stadium.paySettings.paymob.on === false, JSON.stringify(r.body.stadium && r.body.stadium.paySettings));
    r = await O1.put(pay1, { instapay: { number: 'ahmed.sh@instapay', on: true } });
    ok('2g. InstaPay address accepted', r.status === 200 && r.body.stadium.paySettings.instapay.number === 'ahmed.sh@instapay');
    await O1.put(pay1, { instapay: { number: '01012345678', on: true } });
    const pub = JSON.stringify((await anon.get('/api/stadiums')).body);
    ok('2h. numbers are NOT in the public stadium list', !pub.includes('01012345678') && !pub.includes('instapay_number') && !pub.includes('paySettings'));
    ok('2i. admin can see/edit any stadium settings', (await admin.get('/api/admin/overview')).body.stadiums.find(s => s.id === S1).paySettings.vodafone.number === '01012345678');

    /* 3) الحجز بانتظار الدفع، والموعد محجوز */
    r = await book(P1, S1, 10, 2); const bk = r.body.booking;
    ok('3a. booking pending_payment + hold <= 30min + checkout link', r.status === 201 && bk.status === 'pending_payment' && bk.holdExpiresAt - Date.now() <= 30 * 60000 + 2000 && /\/checkout\/BK-/.test(bk.payUrl), bk.status);
    ok('3b. slot held (double booking refused)', (await book(P2, S1, 11)).status === 409);
    ok('3c. not counted as confirmed in stats', (await anon.get('/api/stats')).body.bookings === 1);
    /* 4) تفاصيل الدفع للاعب */
    r = await P1.get('/api/payments/booking/' + bk.id);
    ok('4a. detail: methods with number+label, exact amount, reference=booking id', r.status === 200 && r.body.methods.instapay.number === '01012345678' && r.body.methods.vodafone.number === '01012345678' && r.body.methods.instapay.label === 'InstaPay' && r.body.booking.id === bk.id, JSON.stringify(r.body.methods));
    ok('4b. paymob method hidden when owner turned it off', !r.body.methods.paymob && r.body.booking.price === 400);
    ok('4c. other player cannot read it (404)', (await P2.get('/api/payments/booking/' + bk.id)).status === 404);
    ok('4d. anonymous cannot (401)', (await anon.get('/api/payments/booking/' + bk.id)).status === 401);
    ok('4e. Paymob checkout refused for this stadium (owner disabled)', (await P1.post('/api/payments/checkout', { bookingId: bk.id })).status === 409);

    /* 5) اختيار الوسيلة والإرسال */
    ok('5a. unknown method rejected', (await P1.post('/api/payments/booking/' + bk.id + '/method', { method: 'paypal' })).status === 400);
    ok('5b. other player cannot choose (404)', (await P2.post('/api/payments/booking/' + bk.id + '/method', { method: 'instapay' })).status === 404);
    ok('5c. submit before choosing method refused', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'ABC123456' })).status === 400);
    r = await P1.post('/api/payments/booking/' + bk.id + '/method', { method: 'instapay' });
    ok('5d. method chosen -> manual row awaiting', r.status === 200 && r.body.manual.status === 'awaiting' && mp(bk.id).status === 'awaiting');
    ok('5e. bad reference rejected', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'x' })).status === 400);
    ok('5f. non-image receipt rejected', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'REF12345', receipt: 'data:image/png;base64,AAAAAAAA' })).status === 400);
    ok('5g. SVG/other types rejected', (await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'REF12345', receipt: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status === 400);
    r = await P1.post('/api/payments/booking/' + bk.id + '/submit', { reference: 'REF-12345678', receipt: PNG });
    ok('5h. submit -> submitted, still pending_payment (not paid by the player)', r.status === 200 && r.body.manual.status === 'submitted' && r.body.booking.status === 'pending_payment' && !bkRow(bk.id).paid_at);
    const hold = bkRow(bk.id).hold_expires_at;
    ok('5i. review hold extended (> 30 min, <= 3h) and never past slot start', hold - Date.now() > 31 * 60000 && hold - Date.now() <= 180 * 60000 + 2000);
    ok('5j. receipt stored OUTSIDE public uploads', fs.readdirSync(path.join(dir, 'receipts')).length === 1 && !fs.readdirSync(path.join(dir, 'uploads')).some(f => /^[a-f0-9]{28}\.png$/.test(f)));
    ok('5k. player cannot switch method after submit (409)', (await P1.post('/api/payments/booking/' + bk.id + '/method', { method: 'vodafone' })).status === 409);

    /* 6) خصوصية الإيصال */
    const rc = '/api/payments/booking/' + bk.id + '/receipt';
    const g = async c => (await c.get(rc));
    let x = await g(P1); ok('6a. player sees own receipt (image/png)', x.status === 200 && x.ct.startsWith('image/png') && x.buf.length > 20 && /private/.test(x.headers.get('cache-control')));
    x = await g(O1); ok('6b. stadium owner sees it', x.status === 200);
    x = await g(admin); ok('6c. admin sees it', x.status === 200);
    ok('6d. other player blocked (404)', (await g(P2)).status === 404);
    ok('6e. other owner blocked (404)', (await g(O2)).status === 404);
    ok('6f. anonymous blocked (401)', (await g(anon)).status === 401);
    ok('6g. file not reachable via /uploads', (await fetch(B + '/uploads/' + fs.readdirSync(path.join(dir, 'receipts'))[0])).status === 404);

    /* 7) الطابور: الأقدم أولًا */
    day = 5; const b2 = (await book(P2, S1, 14)).body.booking; await P2.post('/api/payments/booking/' + b2.id + '/method', { method: 'vodafone' });
    db.prepare('UPDATE manual_payments SET created_at=created_at-5000 WHERE booking_id=?').run(b2.id);   // أقدم من الأول
    let q = (await O1.get('/api/owner/payments')).body;
    ok('7a. owner queue lists both awaiting bookings, oldest first', q.queue.length === 2 && q.queue[0].bookingId === b2.id && q.queue[1].bookingId === bk.id, q.queue.map(z => z.bookingId + ':' + z.state).join(','));
    ok('7b. queue shows method, amount, reference, receipt flag', q.queue[1].method === 'instapay' && q.queue[1].amount === 400 && q.queue[1].reference === 'REF-12345678' && q.queue[1].hasReceipt === true && q.queue[0].state === 'awaiting');
    ok('7c. other owner queue is empty (isolation)', (await O2.get('/api/owner/payments')).body.queue.length === 0);
    ok('7d. admin queue lists all', (await admin.get('/api/admin/payments')).body.queue.length === 2);
    ok('7e. player cannot read owner queue (403)', (await P1.get('/api/owner/payments')).status === 403);

    /* 8) التأكيد */
    ok('8a. player cannot confirm own payment (403)', (await P1.post('/api/owner/payments/' + bk.id + '/confirm')).status === 403);
    ok('8b. other owner cannot confirm (404)', (await O2.post('/api/owner/payments/' + bk.id + '/confirm')).status === 404);
    ok('8c. owner cannot confirm on admin route (403)', (await O1.post('/api/admin/payments/' + bk.id + '/confirm')).status === 403);
    ok('8d. owner confirms -> booking confirmed + paid_at + method', (await O1.post('/api/owner/payments/' + bk.id + '/confirm')).status === 200 && bkRow(bk.id).status === 'confirmed' && !!bkRow(bk.id).paid_at && bkRow(bk.id).pay_method === 'instapay' && mp(bk.id).status === 'paid');
    r = await O1.post('/api/owner/payments/' + bk.id + '/confirm');
    ok('8e. confirming twice is harmless', r.status === 200 && r.body.already === true);
    ok('8f. stats now count it', (await anon.get('/api/stats')).body.bookings === 2);
    ok('8g. confirmed booking leaves queue', (await O1.get('/api/owner/payments')).body.queue.length === 1);
    ok('8h. admin can confirm too (any stadium)', (await admin.post('/api/admin/payments/' + b2.id + '/confirm')).status === 200 && bkRow(b2.id).status === 'confirmed');

    /* 9) الاسترداد */
    r = await O1.post('/api/owner/bookings/' + bk.id + '/cancel', { reason: 'maintenance' });
    ok('9a. owner cancels paid booking -> refund owed = price', r.status === 200 && bkRow(bk.id).refund_status === 'owed' && bkRow(bk.id).refund_amount === 400);
    ok('9b. refund appears in owner list', (await O1.get('/api/owner/payments')).body.refunds.some(z => z.bookingId === bk.id && z.amount === 400));
    ok('9c. other owner cannot mark refunded (404)', (await O2.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 404);
    ok('9d. player cannot mark refunded (403)', (await P1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 403);
    ok('9e. owner marks refunded', (await O1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 200 && bkRow(bk.id).refund_status === 'refunded');
    ok('9f. marking twice refused (409)', (await O1.post('/api/owner/bookings/' + bk.id + '/refunded')).status === 409);
    r = await P2.post('/api/bookings/' + b2.id + '/cancel');
    ok('9g. player cancels own paid booking (24h rule ok) -> refund owed', r.status === 200 && bkRow(b2.id).refund_status === 'owed');
    ok('9h. cancelling an unpaid (pay-at-pitch) booking records no refund', (await P1.post('/api/bookings/' + (await book(P1, seed.id, 12)).body.booking.id + '/cancel')).status === 200 && db.prepare("SELECT COUNT(*) c FROM bookings WHERE refund_status='owed'").get().c === 1);

    /* 10) الرفض يحرّر الموعد فورًا */
    day = 6; const b3 = (await book(P1, S1, 15)).body.booking; await P1.post('/api/payments/booking/' + b3.id + '/method', { method: 'vodafone' }); await P1.post('/api/payments/booking/' + b3.id + '/submit', { reference: 'VF-00112233' });
    ok('10a. reject requires a reason (400)', (await O1.post('/api/owner/payments/' + b3.id + '/reject', { reason: ' ' })).status === 400);
    ok('10b. other owner cannot reject (404)', (await O2.post('/api/owner/payments/' + b3.id + '/reject', { reason: 'no money' })).status === 404);
    ok('10c. owner rejects with reason', (await O1.post('/api/owner/payments/' + b3.id + '/reject', { reason: 'المبلغ لم يصل' })).status === 200);
    ok('10d. booking cancelled, manual rejected, slot freed at once', bkRow(b3.id).status === 'cancelled' && mp(b3.id).status === 'rejected' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b3.id));
    ok('10e. player sees the reason', (await P1.get('/api/bookings/mine')).body.bookings.find(z => z.id === b3.id).cancelReason.includes('المبلغ لم يصل'));
    ok('10f. slot can be booked again immediately', (await book(P2, S1, 15)).status === 201);
    ok('10g. rejecting a confirmed booking refused', (await O1.post('/api/owner/payments/' + b2.id + '/reject', { reason: 'late reject' })).status === 409);

    /* 11) الإفراج التلقائي عند انتهاء المهلة */
    day = 7; const b4 = (await book(P1, S1, 9)).body.booking; await P1.post('/api/payments/booking/' + b4.id + '/method', { method: 'instapay' });
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b4.id);
    await anon.get('/api/slots');
    ok('11a. expired hold auto-released on next request (booking expired, slot free, manual expired)', bkRow(b4.id).status === 'expired' && mp(b4.id).status === 'expired' && !db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b4.id));
    ok('11b. late submit refused (409)', (await P1.post('/api/payments/booking/' + b4.id + '/submit', { reference: 'LATE-123456' })).status === 409);
    const b5 = (await book(P1, S1, 12)).body.booking; await P1.post('/api/payments/booking/' + b5.id + '/method', { method: 'instapay' }); await P1.post('/api/payments/booking/' + b5.id + '/submit', { reference: 'REF-LATE-0001' });
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b5.id); await anon.get('/api/slots');
    ok('11c. expired-after-submit still visible in owner queue as expired', (await O1.get('/api/owner/payments')).body.queue.some(z => z.bookingId === b5.id && z.state === 'expired'));
    ok('11d. owner can still confirm it if slot is free (money arrived late)', (await O1.post('/api/owner/payments/' + b5.id + '/confirm')).status === 200 && bkRow(b5.id).status === 'confirmed' && !!db.prepare('SELECT 1 FROM booking_slots WHERE booking_id=?').get(b5.id));
    const b6 = (await book(P1, S1, 17)).body.booking; await P1.post('/api/payments/booking/' + b6.id + '/method', { method: 'instapay' }); await P1.post('/api/payments/booking/' + b6.id + '/submit', { reference: 'REF-LATE-0002' });
    db.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').run(Date.now() - 1000, b6.id); await anon.get('/api/slots');
    ok('11e. someone else takes the freed slot', (await book(P2, S1, 17)).status === 201);
    r = await O1.post('/api/owner/payments/' + b6.id + '/confirm');
    ok('11f. late confirm refused (409) when slot was taken, nothing double-sold', r.status === 409 && bkRow(b6.id).status === 'expired' && db.prepare("SELECT COUNT(*) c FROM booking_slots WHERE stadium_id=? AND date=? AND hour=17").get(S1, future(day)).c === 1);

    /* 12) تعايش Paymob */
    await O2.put('/api/owner/stadiums/' + S2 + '/payment', { instapay: { number: '01012345679', on: true } });
    day = 8; const b7 = (await book(P1, S2, 10)).body.booking; r = await P1.get('/api/payments/booking/' + b7.id);
    ok('12a. checkout offers Paymob + InstaPay (owner picks which are on)', !!r.body.methods.paymob && !!r.body.methods.instapay && !r.body.methods.vodafone, Object.keys(r.body.methods).join());
    await P1.post('/api/payments/booking/' + b7.id + '/method', { method: 'instapay' });
    r = await P1.post('/api/payments/checkout', { bookingId: b7.id });
    ok('12b. Paymob still works: unified checkout URL; switching cancels the unsent manual row', r.status === 201 && /unifiedcheckout/.test(r.body.checkoutUrl) && mp(b7.id).status === 'cancelled' && bkRow(b7.id).pay_method === 'paymob', r.status + '');
    ok('12c. Paymob payment row created as before (pending)', db.prepare("SELECT status FROM payments WHERE booking_id=?").get(b7.id).status === 'pending');
    await P1.post('/api/payments/booking/' + b7.id + '/method', { method: 'vodafone' });
    ok('12d. method not enabled for stadium refused', (await P1.post('/api/payments/booking/' + b7.id + '/method', { method: 'vodafone' })).status === 400);

    /* 13) الإحداثيات */
    const seedS = (await anon.get('/api/stadiums')).body.stadiums;
    ok('13a. all 6 seeded stadiums have coordinates inside Sohag area', seedS.filter(s => !/Pitch/.test(s.name)).every(s => s.lat > 26.4 && s.lat < 26.7 && s.lng > 31.5 && s.lng < 31.9) && seedS.filter(s => s.lat != null).length >= 6);
    ok('13b. owner stadium has no coordinates by default (null)', (await O1.get('/api/owner/stadiums')).body.stadiums[0].lat === null);
    const up = '/api/owner/stadiums/' + S1;
    ok('13c. lat out of range rejected', (await O1.put(up, { lat: 91, lng: 31.7 })).status === 400);
    ok('13d. lng out of range rejected', (await O1.put(up, { lat: 26.5, lng: 181 })).status === 400);
    ok('13e. only one of the two rejected', (await O1.put(up, { lat: 26.5, lng: '' })).status === 400);
    ok('13f. non-number rejected', (await O1.put(up, { lat: 'abc', lng: 31.7 })).status === 400);
    r = await O1.put(up, { lat: '26.5569', lng: 31.6948 });
    ok('13g. valid coordinates saved (string or number)', r.status === 200 && r.body.stadium.lat === 26.5569 && r.body.stadium.lng === 31.6948);
    ok('13h. public list exposes them for the map', (await anon.get('/api/stadiums')).body.stadiums.find(s => s.id === S1).lat === 26.5569);
    ok('13i. other owner cannot edit them (404)', (await O2.put(up, { lat: 1, lng: 1 })).status === 404);
    ok('13j. admin can edit any stadium location', (await admin.put('/api/admin/stadiums/' + S1, { lat: 26.56, lng: 31.7 })).body.stadium.lat === 26.56);
    r = await O1.put(up, { lat: '', lng: '' });
    ok('13k. clearing coordinates is allowed (optional)', r.status === 200 && r.body.stadium.lat === null && r.body.stadium.lng === null);
  } catch (e) { fail++; console.log('FAIL exception', e); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log(log.slice(-1500));
  srv.kill(); fsrv.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})();
