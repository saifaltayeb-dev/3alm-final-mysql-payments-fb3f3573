/* اختبار نقاط الثقة ورمز التحقق من الحجز. يشغّل خادمًا مؤقتًا بقاعدة بيانات مؤقتة ولا يمس بياناتك.
   التشغيل: node --no-warnings tests/trust.test.js */
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-trust-')), PORT = 3900 + Math.floor(Math.random() * 300), B = 'http://localhost:' + PORT;
const ADMIN_PW = 'Adm1nTest99', STRONG = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : '')); };

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); }
  post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
  put(u, b) { return this.call('PUT', u, b); }
}
const future = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const score = async c => (await c.get('/api/me')).body.user.trust;

(async () => {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0', OWNER_REG_LIMIT: '30' }) });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  try {
    const admin = new Client(), owner = new Client(), user = new Client(), anon = new Client();
    ok('admin login', (await admin.post('/api/login', { email: 'admin@3almelshabab.com', password: ADMIN_PW })).status === 200);
    const code = (await admin.post('/api/admin/codes', { label: 'Trust test owner', days: 7 })).body.code;
    let r = await owner.post('/api/owner/register', { name: 'Owner Trust', phone: '01012345678', email: 'trust.owner@t.com', password: STRONG, stadiumName: 'Trust Arena', address: 'Sohag, Trust St.', code });
    ok('owner registered', r.status === 201, r.body && r.body.error);
    const sid = (await owner.get('/api/owner/stadiums')).body.stadiums[0].id;
    r = await owner.put('/api/owner/stadiums/' + sid, { name: 'Trust Arena', address: 'Sohag, Trust St.', type: '11', price: 100, open: 8, close: 24, bookable: true, published: true });
    ok('stadium published at 100 EGP', r.status === 200 && r.body.stadium.published, r.body && r.body.error);

    r = await user.post('/api/register', { name: 'Trust Player', email: 'trust.player@t.com', phone: '01098765432', password: STRONG });
    ok('player registered', r.status === 201);
    const vdb = new DatabaseSync(path.join(dir, 'app.db'));
    vdb.prepare('UPDATE users SET email_verified=1 WHERE email=?').run('trust.player@t.com');   // تأكيد البريد شرط للدخول
    vdb.close();
    await user.post('/api/login', { email: 'trust.player@t.com', password: STRONG });
    const uid = (await user.get('/api/me')).body.user.id;
    let t = await score(user);
    ok('baseline is 50 with no bookings', t && t.score === 50 && t.max === 100, JSON.stringify(t));
    ok('baseline level is متوسط', t.level === 'ثقة متوسطة', t.level);

    /* 1) حجز على ملعب بلا وسيلة دفع: يتأكد فورًا = +6 */
    let bk = (await user.post('/api/bookings', { stadiumId: sid, date: future(3), hour: 10, duration: 1, name: 'Trust Player', phone: '01098765432' })).body.booking;
    ok('booking without payment is confirmed', bk && bk.status === 'confirmed', bk && bk.status);
    t = await score(user);
    ok('confirmed booking adds 6 (50 -> 56)', t.score === 56, JSON.stringify(t.counts));

    /* 2) المالك يفعّل المحفظة: الحجز الجديد يصبح بانتظار الدفع ولا يُحسب */
    r = await owner.put('/api/owner/stadiums/' + sid + '/payment', { vodafone: { number: '01012345678', on: true } });
    ok('owner enables the mobile wallet', r.status === 200 && r.body.stadium.paySettings.vodafone.on);
    const pend = (await user.post('/api/bookings', { stadiumId: sid, date: future(3), hour: 12, duration: 1, name: 'Trust Player', phone: '01098765432' })).body.booking;
    ok('new booking awaits payment', pend && pend.status === 'pending_payment', pend && pend.status);
    t = await score(user);
    ok('pending booking does not count (still 56)', t.score === 56, JSON.stringify(t.counts));

    /* 3) تأكيد المالك بعد الدفع = +10 */
    ok('pick wallet method', (await user.post('/api/payments/booking/' + pend.id + '/method', { method: 'vodafone' })).status === 200);
    ok('submit transfer reference', (await user.post('/api/payments/booking/' + pend.id + '/submit', { reference: 'TRX-99887766' })).status === 200);
    t = await score(user);
    ok('submitted but unconfirmed still 56', t.score === 56, JSON.stringify(t.counts));
    r = await owner.post('/api/owner/payments/' + pend.id + '/confirm', {});
    ok('owner confirms the payment', r.status === 200 && r.body.ok, r.body && r.body.error);
    t = await score(user);
    ok('owner-confirmed paid booking adds 10 (56 -> 66)', t.score === 66, JSON.stringify(t.counts));

    /* 4) حجز قديم منتهي (موعد مضى ولم يُلغَ): +6 +4 */
    const db = new DatabaseSync(path.join(dir, 'app.db'));
    db.prepare("INSERT INTO bookings(id,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('BK-AAA00001', uid, sid, '2025-01-02', 10, 1, 100, 'Trust Player', '01098765432', '', 'confirmed', Date.now());
    t = await score(user);
    ok('past kept booking adds 10 more (66 -> 76)', t.score === 76, JSON.stringify(t.counts));

    /* 5) إلغاء اللاعب لحجز مؤكد = -8 */
    r = await user.post('/api/bookings/' + bk.id + '/cancel', {});
    ok('player cancels a confirmed booking', r.status === 200, r.body && r.body.error);
    t = await score(user);
    ok('player cancellation costs 8 (76 -> 68)', t.score === 68, JSON.stringify(t.counts));

    /* 6) إلغاء المالك لا يُحسب على اللاعب */
    r = await owner.post('/api/owner/bookings/' + pend.id + '/cancel', { reason: 'صيانة الملعب' });
    ok('owner cancels a confirmed booking', r.status === 200, r.body && r.body.error);
    t = await score(user);
    ok('owner cancellation costs nothing (still 68)', t.score === 68, JSON.stringify(t.counts));

    /* 7) السقف 100 */
    for (let i = 0; i < 4; i++) {
      const bid = 'BK-AAA0000' + (2 + i);
      db.prepare("INSERT INTO bookings(id,user_id,stadium_id,date,hour,duration,price,name,phone,notes,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(bid, uid, sid, future(5 + i), 14, 1, 100, 'Trust Player', '01098765432', '', 'confirmed', Date.now());
      db.prepare("INSERT INTO manual_payments(id,booking_id,user_id,method,amount,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
        .run('MP-' + i + '-TEST', bid, uid, 'vodafone', 100, 'paid', Date.now(), Date.now());
    }
    t = await score(user);
    ok('score is capped at 100', t.score === 100 && t.level === 'ثقة ممتازة', JSON.stringify({ score: t.score, level: t.level }));
    db.close();

    /* 8) صاحب الملعب يرى نقاط العميل بجانب اسمه */
    const ob = (await owner.get('/api/owner/bookings')).body.bookings;
    ok('owner bookings carry the player trust score', ob.length > 0 && ob.every(b => b.userTrust && b.userTrust.score === 100), JSON.stringify(ob.map(b => b.userTrust && b.userTrust.score)));

    /* 9) التحقق من رمز الحجز بلا تسجيل دخول، وبلا بيانات شخصية */
    const conf = (await user.get('/api/bookings/mine')).body.bookings.find(b => b.status === 'confirmed');
    r = await anon.get('/api/verify/' + conf.id);
    ok('verify endpoint works without login', r.status === 200 && r.body.booking.id === conf.id, r.status);
    const raw = JSON.stringify(r.body);
    ok('verify payload has no name/phone/email', !/Trust Player/.test(raw) && !/01098765432/.test(raw) && !/email/.test(raw));
    ok('verify payload has stadium, date, slot and status', r.body.booking.stadiumName === 'Trust Arena' && r.body.booking.date === conf.date && r.body.booking.hour === conf.hour && !!r.body.booking.status);
    ok('unknown reference returns 404', (await anon.get('/api/verify/BK-00000000')).status === 404);
    ok('malformed reference rejected', (await anon.get('/api/verify/not-a-booking')).status === 404);
    /* 10) رمز تحقق خاص بكل حجز، يُقبل كتابةً عند تعذّر المسح */
    const mine = (await user.get('/api/bookings/mine')).body.bookings.filter(b => b.id === bk.id || b.id === pend.id);   // الحجوزات المنشأة من الواجهة (الباقي أُدرج مباشرة في قاعدة البيانات)
    const codes = mine.map(b => b.verifyCode);
    ok('every booking has a 6-character verification code', codes.every(c => /^[2-9A-HJ-NP-Z]{6}$/.test(c || '')), JSON.stringify(codes));
    ok('codes are unique per booking (not one shared code)', codes.length > 1 && new Set(codes).size === codes.length);
    r = await anon.get('/api/verify/' + codes[0]);
    ok('owner can verify by typing the code', r.status === 200 && r.body.booking.verifyCode === codes[0] && r.body.booking.id === mine[0].id, r.status);
    ok('lowercase code is accepted', (await anon.get('/api/verify/' + codes[0].toLowerCase())).status === 200);
    ok('unknown code is rejected', (await anon.get('/api/verify/ZZZZZZ')).status === 404);
    ok('trust score is not exposed on the public verify endpoint', !('trust' in r.body) && !('trust' in r.body.booking) && !('userTrust' in r.body.booking));
  } catch (e) { fail++; console.log('FAIL (exception)', e); }
  finally { srv.kill(); console.log('\n' + pass + ' passed, ' + fail + ' failed'); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} process.exit(fail ? 1 : 0); }
})();
