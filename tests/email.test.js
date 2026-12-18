/* اختبار البريد: تأكيد الحساب، استعادة كلمة المرور، ومسار رمز الهاتف (OTP).
   يشغّل خادمًا مؤقتًا بقاعدة بيانات مؤقتة ولا يمس بياناتك، وبدون SMTP حقيقي (الرسائل تُطبع في السجل).
   التشغيل: node --no-warnings tests/email.test.js */
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email-')), PORT = 4200 + Math.floor(Math.random() * 200), B = 'http://localhost:' + PORT;
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email2-')), PORT2 = PORT + 500, B2 = 'http://localhost:' + PORT2;
const ADMIN_PW = 'Adm1nTest99', STRONG = 'Passw0rdX';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function mkClient(base) {
  return class Client {
    constructor() { this.sid = ''; this.base = base; }
    async call(method, url, body) {
      const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
      const r = await fetch(this.base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    }
    get(u) { return this.call('GET', u); }
    post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
  };
}
const Client = mkClient(B), Client2 = mkClient(B2);

function start(port, dataDir, extraEnv) {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dataDir, ADMIN_PASSWORD: ADMIN_PW, PAYMENT_DEMO: '0', OWNER_REG_LIMIT: '30' }, extraEnv || {}) });
  const box = { srv, log: '' };
  srv.stdout.on('data', d => box.log += d); srv.stderr.on('data', d => box.log += d);
  return box;
}
async function waitLog(box, re, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const m = box.log.match(re); if (m) return m; await sleep(50); }
  return null;
}
const VERIFY_RE = /verify-email\/([A-Za-z0-9_-]{20,90})/, RESET_RE = /reset\/([A-Za-z0-9_-]{20,90})/;
const dbOf = d => new DatabaseSync(path.join(d, 'app.db'));

(async () => {
  const s1 = start(PORT, dir, { SMS_PROVIDER: '' });
  const booted = await waitLog(s1, /http:\/\/localhost/);
  if (!booted) { console.error('server failed\n' + s1.log); process.exit(1); }
  try {
    const u1 = new Client(), u2 = new Client(), u3 = new Client(), anon = new Client();

    /* ---------- 0) حالة الإعداد عند التشغيل ---------- */
    ok('startup says email is not configured', /\[البريد\] غير مُهيأ/.test(s1.log), (s1.log.match(/\[البريد\].*/) || [''])[0]);
    ok('startup says SMS is off', /\[SMS\] غير مفعّل/.test(s1.log), (s1.log.match(/\[SMS\].*/) || [''])[0]);
    let r = await anon.get('/api/auth/config');
    ok('config reports email=false, sms=false', r.status === 200 && r.body.email === false && r.body.sms === false, JSON.stringify(r.body));

    /* ---------- 1) القوالب: عربي RTL + الرابط + سطر الصلاحية ---------- */
    const mail = require('../server/mail');
    const tv = mail.templates.verify({ name: 'أحمد', link: 'https://example.com/verify-email/abc', hours: 24 });
    ok('verify template is Arabic RTL', /dir="rtl" lang="ar"/.test(tv.html) && /أكّد بريدك الإلكتروني/.test(tv.html));
    ok('verify template has the link and the expiry line', tv.html.includes('https://example.com/verify-email/abc') && /24 ساعة/.test(tv.html) && /24 ساعة/.test(tv.text));
    const tr = mail.templates.reset({ name: 'أحمد', link: 'https://example.com/reset/abc', minutes: 30 });
    ok('reset template has the link and a 30-minute expiry', tr.html.includes('https://example.com/reset/abc') && /30 دقيقة/.test(tr.html) && /dir="rtl"/.test(tr.html));
    ok('templates escape the recipient name', /&lt;b&gt;/.test(mail.templates.verify({ name: '<b>x', link: 'l', hours: 1 }).html));

    /* ---------- 2) التسجيل يرسل رسالة تأكيد ولا يعطّل الحجز ---------- */
    s1.log = '';
    r = await u1.post('/api/register', { name: 'Player One', email: 'one@t.com', phone: '01098765432', password: STRONG });
    ok('signup succeeds without SMTP', r.status === 201, r.body && r.body.error);
    ok('signup asks for verification and opens no session', r.body.needsVerification === true && !u1.sid, JSON.stringify(r.body).slice(0, 120));
    ok('signup response has emailVerified=false', r.body.user && r.body.user.emailVerified === false);
    r = await u1.get('/api/me');
    ok('signup does not log the user in', r.body.user === null);
    r = await u1.post('/api/login', { email: 'one@t.com', password: 'WrongPass1' });
    ok('a wrong password before verification stays a generic 401', r.status === 401 && !r.body.needVerify, JSON.stringify(r.body));
    r = await u1.post('/api/login', { email: 'one@t.com', password: STRONG });
    ok('login is refused until the email is verified', r.status === 403 && r.body.needVerify === true && /تأكد بريدك/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 140));
    let m = await waitLog(s1, VERIFY_RE);
    ok('a verification link was produced at signup', !!m, s1.log.slice(-200));
    const vtok = m && m[1];
    ok('signup email is addressed to the player', /إلى: one@t\.com/.test(s1.log));

    /* ---------- 3) رابط التأكيد: مرة واحدة، ورمز خاطئ مرفوض ---------- */
    r = await anon.post('/api/auth/verify-email', { token: 'x'.repeat(43) });
    ok('wrong verification token is rejected', r.status === 400, r.body && r.body.error);
    r = await u1.post('/api/auth/verify-email', { token: vtok });
    ok('verification token works and signs the user in', r.status === 200 && r.body.loggedIn === true, r.body && r.body.error);
    r = await u1.get('/api/me');
    ok('email becomes verified and the session is live', r.body.user && r.body.user.emailVerified === true);
    r = await anon.post('/api/auth/verify-email', { token: vtok });
    ok('verification token cannot be used twice', r.status === 400, r.body && r.body.error);
    r = await anon.post('/api/login', { email: 'one@t.com', password: STRONG });
    ok('login works after verification', r.status === 200);

    /* ---------- 4) رمز منتهي الصلاحية ---------- */
    s1.log = '';
    await u2.post('/api/register', { name: 'Player Two', email: 'two@t.com', phone: '01098765433', password: STRONG });
    m = await waitLog(s1, VERIFY_RE);
    const vtok2 = m && m[1];
    let db = dbOf(dir);
    const uid2 = db.prepare('SELECT id FROM users WHERE email=?').get('two@t.com').id;
    db.prepare("UPDATE auth_tokens SET expires_at=? WHERE user_id=? AND kind='verify' AND used_at IS NULL").run(Date.now() - 1000, uid2);
    r = await anon.post('/api/auth/verify-email', { token: vtok2 });
    ok('expired verification token is rejected', r.status === 400, r.body && r.body.error);
    db.close();

    /* ---------- 5) إعادة الإرسال ---------- */
    s1.log = '';
    r = await u2.post('/api/auth/verify-email/resend', { email: 'two@t.com', password: 'WrongPass1' });
    ok('resend from the login page needs the right password', r.status === 401, JSON.stringify(r.body));
    r = await u2.post('/api/auth/verify-email/resend', { email: 'two@t.com', password: STRONG });
    ok('resend from the login page works with the right password', r.status === 200 && r.body.verified === false, JSON.stringify(r.body));
    m = await waitLog(s1, VERIFY_RE);
    ok('resend produces a fresh link', !!m);
    const vtok2b = m && m[1];
    r = await u2.post('/api/auth/verify-email', { token: vtok2b });
    ok('the resent link works and signs the user in', r.status === 200 && r.body.loggedIn === true, r.body && r.body.error);
    r = await u2.post('/api/auth/verify-email/resend', {});
    ok('resend inside the account says already verified', r.status === 200 && r.body.verified === true, JSON.stringify(r.body));
    r = await new Client().post('/api/auth/verify-email/resend', {});
    ok('resend with neither a session nor a password is refused', r.status === 401, r.status + ' ' + JSON.stringify(r.body));

    /* ---------- 6) نسيت كلمة المرور: رد محايد دائمًا ---------- */
    s1.log = '';
    const unknown = await anon.post('/api/auth/forgot', { id: 'nobody@t.com' });
    ok('forgot for an unknown email returns 200', unknown.status === 200);
    ok('no email is sent for an unknown account', !RESET_RE.test(s1.log));
    s1.log = '';
    const known = await anon.post('/api/auth/forgot', { id: 'one@t.com' });
    ok('forgot for a known email returns 200', known.status === 200);
    ok('the answer is identical for known and unknown accounts', known.body.message === unknown.body.message, JSON.stringify([known.body.message, unknown.body.message]));
    m = await waitLog(s1, RESET_RE);
    ok('a reset link is sent to the known account', !!m);
    const rtok = m && m[1];

    /* ---------- 7) صفحة الرابط + تغيير كلمة المرور ---------- */
    r = await anon.get('/api/auth/reset/' + rtok);
    ok('reset token is reported valid', r.status === 200 && r.body.valid === true && r.body.minutes > 0 && r.body.minutes <= 30, JSON.stringify(r.body));
    r = await anon.get('/api/auth/reset/' + 'y'.repeat(43));
    ok('a made-up reset token is invalid', r.body.valid === false);
    r = await anon.post('/api/auth/reset', { token: rtok, password: 'weak' });
    ok('weak new password is rejected', r.status === 400 && r.body.field === 'password', r.body && r.body.error);
    r = await anon.post('/api/auth/reset', { token: rtok, password: 'NewPass123' });
    ok('reset with a strong password succeeds', r.status === 200, r.body && r.body.error);
    r = await u1.get('/api/me');
    ok('old sessions are signed out after a reset', r.body.user === null);
    r = await anon.post('/api/login', { email: 'one@t.com', password: 'NewPass123' });
    ok('login works with the new password', r.status === 200, r.status + ' ' + JSON.stringify(r.body));
    r = await anon.post('/api/login', { email: 'one@t.com', password: STRONG });
    ok('the old password stops working', r.status === 401, r.status + ' ' + JSON.stringify(r.body));
    r = await anon.post('/api/auth/reset', { token: rtok, password: 'Another123' });
    ok('the reset link cannot be used twice', r.status === 400, r.body && r.body.error);

    /* ---------- 8) رابط استعادة منتهي ---------- */
    s1.log = '';
    await anon.post('/api/auth/forgot', { id: 'two@t.com' });
    m = await waitLog(s1, RESET_RE);
    const rtok2 = m && m[1];
    db = dbOf(dir);
    const uid3 = db.prepare('SELECT id FROM users WHERE email=?').get('two@t.com').id;
    db.prepare("UPDATE auth_tokens SET expires_at=? WHERE user_id=? AND kind='reset' AND used_at IS NULL").run(Date.now() - 1000, uid3);
    db.close();
    r = await anon.post('/api/auth/reset', { token: rtok2, password: 'FreshPass123' });
    ok('an expired reset link is rejected', r.status === 400, r.body && r.body.error);

    /* ---------- 8b) حساب جديد: ممنوع الدخول، ورابط الاستعادة من البريد يؤكد البريد ---------- */
    s1.log = '';
    r = await anon.post('/api/register', { name: 'Player Three', email: 'three@t.com', phone: '01098765444', password: STRONG });
    ok('a fresh account is created unverified', r.status === 201 && r.body.needsVerification === true);
    r = await anon.post('/api/login', { email: 'three@t.com', password: STRONG });
    ok('the fresh account cannot log in yet', r.status === 403 && r.body.needVerify === true);
    s1.log = '';
    await anon.post('/api/auth/forgot', { id: 'three@t.com' });
    m = await waitLog(s1, RESET_RE);
    const rtok3 = m && m[1];
    r = await anon.post('/api/auth/reset', { token: rtok3, password: 'ThirdPass123' });
    ok('resetting through the email link works for an unverified account', r.status === 200, r.body && r.body.error);
    r = await anon.post('/api/login', { email: 'three@t.com', password: 'ThirdPass123' });
    ok('the email reset link also confirms the email, so login works', r.status === 200, r.status + ' ' + JSON.stringify(r.body).slice(0, 100));

    /* ---------- 9) الهاتف بدون مزود رسائل: محايد ولا كود ---------- */
    s1.log = '';
    r = await anon.post('/api/auth/forgot', { id: '01098765432' });
    ok('forgot by phone answers neutrally when SMS is off', r.status === 200 && r.body.message === unknown.body.message);
    await sleep(300);
    ok('no OTP is produced while SMS is off', !/SMS →/.test(s1.log) && !/كود استعادة/.test(s1.log));
    r = await anon.post('/api/auth/otp', { phone: '01098765432', code: '123456' });
    ok('OTP verification is refused while SMS is off', r.status === 400, r.body && r.body.error);
    r = await anon.post('/api/auth/forgot', { id: 'not-an-email' });
    ok('an invalid identifier is rejected without revealing accounts', r.status === 400 && !!r.body.field, JSON.stringify(r.body));
  } finally { s1.srv.kill(); }

  /* ---------- 10) مسار OTP مع مزود رسائل (console) ---------- */
  const s2 = start(PORT2, dir2, { SMS_PROVIDER: 'console' });
  const booted2 = await waitLog(s2, /http:\/\/localhost/);
  if (!booted2) { console.error('second server failed\n' + s2.log); process.exit(1); }
  try {
    const p = new Client2(), anon2 = new Client2();
    ok('startup reports the SMS provider', /\[SMS\] مفعّل عبر المزود: console/.test(s2.log), (s2.log.match(/\[SMS\].*/) || [''])[0]);
    let r = await anon2.get('/api/auth/config');
    ok('config reports sms=true', r.body.sms === true, JSON.stringify(r.body));
    r = await p.post('/api/register', { name: 'Phone Player', email: 'phone@t.com', phone: '01055556666', password: STRONG });
    ok('phone player registered', r.status === 201, r.body && r.body.error);

    s2.log = '';
    r = await anon2.post('/api/auth/forgot', { id: '+20 105 555 6666' });
    ok('forgot by phone (with +20 formatting) answers neutrally', r.status === 200, JSON.stringify(r.body));
    const sm = await waitLog(s2, /\[SMS → [^\]]+\][^\n]*كود استعادة كلمة المرور[^\n]*/);
    ok('an SMS is produced for the phone account', !!sm);
    const codeM = s2.log.match(/كود استعادة كلمة المرور في 3ALM ELSHABAB: (\d{6})/);
    ok('the SMS carries a 6-digit code', !!codeM, s2.log.slice(-160));
    const code = codeM && codeM[1];
    r = await anon2.post('/api/auth/otp', { phone: '01055556666', code: code === '000000' ? '111111' : '000000' });
    ok('a wrong OTP is rejected', r.status === 400, r.body && r.body.error);
    r = await anon2.post('/api/auth/otp', { phone: '01055556666', code });
    ok('the right OTP returns a reset token', r.status === 200 && !!r.body.resetToken, JSON.stringify(r.body));
    const ticket = r.body.resetToken;
    r = await anon2.get('/api/auth/reset/' + ticket);
    ok('the OTP reset token is valid', r.body.valid === true);
    r = await anon2.post('/api/auth/reset', { token: ticket, password: 'PhonePass123' });
    ok('resetting after the OTP succeeds', r.status === 200, r.body && r.body.error);
    r = await anon2.post('/api/login', { email: 'phone@t.com', password: 'PhonePass123' });
    ok('a phone reset does not confirm the email, so login stays blocked', r.status === 403 && r.body.needVerify === true, r.status + ' ' + JSON.stringify(r.body).slice(0, 100));
    r = await anon2.post('/api/auth/otp', { phone: '01055556666', code });
    ok('the OTP cannot be reused', r.status === 400, r.body && r.body.error);

    /* تأكيد البريد من صفحة الدخول ثم الدخول */
    s2.log = '';
    r = await p.post('/api/auth/verify-email/resend', { email: 'phone@t.com', password: 'PhonePass123' });
    ok('the phone user can request the confirmation link with the new password', r.status === 200 && r.body.verified === false, JSON.stringify(r.body));
    const mv = await waitLog(s2, VERIFY_RE);
    ok('the confirmation link is produced', !!mv);
    r = await p.post('/api/auth/verify-email', { token: mv && mv[1] });
    ok('the phone user confirms the email and is signed in', r.status === 200 && r.body.loggedIn === true, r.body && r.body.error);
    r = await anon2.post('/api/login', { email: 'phone@t.com', password: 'PhonePass123' });
    ok('login works after confirming the email', r.status === 200, r.status + ' ' + JSON.stringify(r.body).slice(0, 100));

    /* ---------- 11) حد المحاولات على الاستعادة ---------- */
    let limited = false;
    for (let i = 0; i < 7; i++) { r = await anon2.post('/api/auth/forgot', { id: 'phone@t.com' }); if (r.status === 429) { limited = true; break; } }
    ok('repeated forgot attempts are rate-limited', limited);
  } finally { s2.srv.kill(); }

  /* ---------- 12) إرسال حقيقي عبر SMTP محلي (nodemailer) ---------- */
  const net = require('net');
  const inbox = [];
  const smtp = net.createServer(sock => {
    let inData = false, buf = '', msg = { rcpt: [], data: '' };
    sock.write('220 fake.local ESMTP\r\n');
    sock.on('data', d => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; inbox.push(msg); sock.write('250 2.0.0 Ok queued\r\n'); msg = { rcpt: [], data: '' }; }
          else msg.data += line + '\n';
          continue;
        }
        const up = line.toUpperCase();
        if (up.startsWith('EHLO') || up.startsWith('HELO')) sock.write('250-fake.local\r\n250 8BITMIME\r\n');
        else if (up.startsWith('MAIL FROM')) { msg.from = line; sock.write('250 2.1.0 Ok\r\n'); }
        else if (up.startsWith('RCPT TO')) { msg.rcpt.push(line); sock.write('250 2.1.5 Ok\r\n'); }
        else if (up.startsWith('DATA')) { inData = true; sock.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
        else if (up.startsWith('QUIT')) { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 Ok\r\n');
      }
    });
  });
  await new Promise(res => smtp.listen(0, '127.0.0.1', res));
  const smtpPort = smtp.address().port;
  const s3 = start(PORT2 + 600, fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email3-')), { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: '', SMTP_PASS: '', MAIL_FROM: '3ALM ELSHABAB <no-reply@3alm.test>' });
  try {
    const booted3 = await waitLog(s3, /http:\/\/localhost/);
    ok('server boots with SMTP configured', !!booted3);
    ok('startup reports the SMTP server', /\[البريد\] مفعّل عبر 127\.0\.0\.1:/.test(s3.log), (s3.log.match(/\[البريد\].*/) || [''])[0]);
    const c3 = new (mkClient('http://localhost:' + (PORT2 + 600)))();
    let r = await c3.get('/api/auth/config');
    ok('config reports email=true', r.body.email === true, JSON.stringify(r.body));
    r = await c3.post('/api/register', { name: 'SMTP Player', email: 'smtp@t.com', phone: '01055557777', password: STRONG });
    ok('signup with SMTP configured still returns 201', r.status === 201, r.body && r.body.error);
    for (let i = 0; i < 40 && !inbox.length; i++) await sleep(100);
    ok('a real message reached the SMTP server', inbox.length === 1, 'received ' + inbox.length);
    if (inbox[0]) {
      ok('the message is addressed to the player', /smtp@t\.com/.test(inbox[0].rcpt.join(',')));
      ok('the delivered body carries the verification link', /verify-email\/[A-Za-z0-9_-]{20,}/.test(inbox[0].data));
      ok('the delivered body is the Arabic RTL template', /Content-Type: text\/html/.test(inbox[0].data));
      ok('nothing was logged as unsent when SMTP works', !/بريد لم يُرسَل/.test(s3.log));
    }
  } finally { s3.srv.kill(); smtp.close(); }

  /* ---------- 13) الترقية: حساب قديم (قبل الميزة) يبقى قادرًا على الدخول ---------- */
  const crypto = require('crypto');
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email-mig-'));
  const salt = crypto.randomBytes(16);
  const key = await new Promise((res, rej) => crypto.scrypt('OldPass123', salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k)));
  const mdb = new DatabaseSync(path.join(migDir, 'app.db'));
  mdb.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '',\n" +
    "  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN('user','owner','admin')), pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);");
  mdb.prepare('INSERT INTO users(name,email,phone,role,pass_hash,created_at) VALUES(?,?,?,?,?,?)')
    .run('Old User', 'old@t.com', '01011112222', 'user', 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex'), Date.now());
  mdb.close();
  const s4 = start(PORT2 + 700, migDir, {});
  try {
    await waitLog(s4, /http:\/\/localhost/);
    const c4 = new (mkClient('http://localhost:' + (PORT2 + 700)))();
    let r = await c4.post('/api/login', { email: 'old@t.com', password: 'OldPass123' });
    ok('an account created before the feature still logs in', r.status === 200 && r.body.user.emailVerified === true, r.status + ' ' + JSON.stringify(r.body).slice(0, 110));
  } finally { s4.srv.kill(); }

  /* ---------- 14) إرسال عبر Resend (HTTPS) — المسار الذي يعمل على Railway ---------- */
  const http = require('http');
  const calls = [];
  let failNext = false, failStatus = 422;
  const api = http.createServer((req, res) => {
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, key: req.headers['api-key'], body });
      if (failNext) { res.writeHead(failStatus, { 'Content-Type': 'application/json' }); res.end('{"message":"The domain is not verified"}'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":"re_test_123"}');
    });
  });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const apiPort = api.address().port;
  const apiBase = 'http://127.0.0.1:' + apiPort;

  const s5 = start(PORT2 + 800, fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email5-')),
    { RESEND_API_KEY: 're_fake_key', RESEND_API_URL: apiBase + '/emails', MAIL_FROM: '3ALM ELSHABAB <onboarding@resend.dev>' });
  try {
    await waitLog(s5, /http:\/\/localhost/);
    ok('startup reports Resend as the provider', /\[البريد\] مفعّل عبر Resend/.test(s5.log), (s5.log.match(/\[البريد\].*/) || [''])[0]);
    const c5 = new (mkClient('http://localhost:' + (PORT2 + 800)))();
    let r = await c5.get('/api/auth/config');
    ok('config reports email=true with only a Resend key', r.body.email === true, JSON.stringify(r.body));
    r = await c5.post('/api/register', { name: 'Resend Player', email: 'resend@t.com', phone: '01055558888', password: STRONG });
    ok('signup with Resend configured returns 201', r.status === 201, r.body && r.body.error);
    for (let i = 0; i < 40 && !calls.length; i++) await sleep(100);
    ok('the Resend API received exactly one message', calls.length === 1, 'calls ' + calls.length);
    if (calls[0]) {
      const j = JSON.parse(calls[0].body);
      ok('the Resend call carries the bearer key', calls[0].auth === 'Bearer re_fake_key', String(calls[0].auth));
      ok('the Resend call goes to the /emails endpoint', /\/emails$/.test(calls[0].url), calls[0].url);
      ok('the payload is addressed to the new user', Array.isArray(j.to) && j.to[0] === 'resend@t.com', JSON.stringify(j.to));
      ok('the payload keeps the Arabic subject', /أكّد بريدك/.test(j.subject || ''), String(j.subject).slice(0, 40));
      ok('the payload carries the verification link', /verify-email\/[A-Za-z0-9_-]{20,}/.test(j.html || ''));
      ok('the payload keeps the sender from MAIL_FROM', /onboarding@resend\.dev/.test(j.from || ''), String(j.from));
      ok('nothing was logged as unsent when Resend works', !/بريد لم يُرسَل/.test(s5.log));
    }
    /* فشل المزوّد: لا يعطّل الموقع، ويُسجَّل رد المزوّد كاملًا */
    failNext = true;
    r = await c5.post('/api/auth/forgot', { id: 'resend@t.com' });
    ok('forgot still answers 200 when the provider fails', r.status === 200, r.status + ' ' + JSON.stringify(r.body).slice(0, 80));
    const fl = await waitLog(s5, /\[البريد\] فشل الإرسال.*عبر resend/);
    ok('the failure is logged with the provider name', !!fl, (s5.log.match(/\[البريد\] فشل.*/) || [''])[0]);
    ok('the log carries the provider error body', /domain is not verified/i.test(s5.log));
    ok('the log shows the provider status code', /HTTP 422/.test(s5.log));
  } finally { s5.srv.kill(); }

  /* ---------- 15) إرسال عبر Brevo (HTTPS) ---------- */
  const s6 = start(PORT2 + 900, fs.mkdtempSync(path.join(os.tmpdir(), '3alm-email6-')),
    { BREVO_API_KEY: 'xkeysib-fake', BREVO_API_URL: apiBase + '/v3/smtp/email', MAIL_FROM: '3ALM ELSHABAB <ahmed@example.com>' });
  try {
    await waitLog(s6, /http:\/\/localhost/);
    ok('startup reports Brevo as the provider', /\[البريد\] مفعّل عبر Brevo/.test(s6.log), (s6.log.match(/\[البريد\].*/) || [''])[0]);
    const c6 = new (mkClient('http://localhost:' + (PORT2 + 900)))();
    failNext = false;
    const before = calls.length;
    let r = await c6.post('/api/register', { name: 'Brevo Player', email: 'brevo@t.com', phone: '01055559999', password: STRONG });
    ok('signup with Brevo configured returns 201', r.status === 201, r.body && r.body.error);
    for (let i = 0; i < 40 && calls.length === before; i++) await sleep(100);
    ok('the Brevo API received exactly one message', calls.length === before + 1, 'calls ' + (calls.length - before));
    const b = calls[calls.length - 1];
    if (b && b.url.indexOf('/v3/smtp/email') >= 0) {
      const j = JSON.parse(b.body);
      ok('the Brevo call carries the api-key header', b.key === 'xkeysib-fake', String(b.key));
      ok('the Brevo sender is split into name and email', j.sender && j.sender.email === 'ahmed@example.com' && /3ALM/.test(j.sender.name || ''), JSON.stringify(j.sender));
      ok('the Brevo payload is addressed to the new user', j.to && j.to[0] && j.to[0].email === 'brevo@t.com', JSON.stringify(j.to));
      ok('the Brevo payload carries the verification link', /verify-email\/[A-Za-z0-9_-]{20,}/.test(j.htmlContent || ''));
    }
  } finally { s6.srv.kill(); api.close(); }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
