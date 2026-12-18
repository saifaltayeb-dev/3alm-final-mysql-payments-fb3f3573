/* اختبار الدخول بحساب جوجل: التحقق من رمز ID عبر tokeninfo (بخادم وهمي)، وإنشاء/ربط الحسابات.
   التشغيل: node --no-warnings tests/google.test.js */
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { DatabaseSync } = require('node:sqlite');
const PORT = 4700 + Math.floor(Math.random() * 100), B = 'http://localhost:' + PORT;
const CID = 'test-client-123.apps.googleusercontent.com';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function start(port, dir, env) {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99', PAYMENT_DEMO: '0' }, env || {}) });
  const box = { srv, log: '' };
  srv.stdout.on('data', d => box.log += d); srv.stderr.on('data', d => box.log += d);
  return box;
}
const waitLog = async (box, re, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(box.log)) return true; await sleep(50); } return false; };

class C {
  constructor(base) { this.sid = ''; this.base = base; }
  async call(m, u, b) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(this.base + u, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m2 = sc.match(/sid=([a-f0-9]*)/); if (m2) this.sid = m2[1]; }
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
}

/* خادم tokeninfo وهمي: الرمز نفسه يحدد الرد */
const now = () => Math.floor(Date.now() / 1000);
const PAYLOADS = {
  'good-new': { aud: CID, iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'gnew@t.com', name: 'لاعب جوجل', sub: '1001' },
  'good-player': { aud: CID, iss: 'accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'gplayer@t.com', name: 'لاعب موجود', sub: '1002' },
  'good-owner-unverified': { aud: CID, iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'owner1@t.com', name: 'مالك', sub: '1003' },
  'good-owner-ok': { aud: CID, iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'owner2@t.com', name: 'مالك مؤكد', sub: '1004' },
  'good-suspended': { aud: CID, iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'susp@t.com', name: 'موقوف', sub: '1005' },
  'bad-aud': { aud: 'someone-else.apps.googleusercontent.com', iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'true', email: 'attacker@t.com', sub: '9' },
  'bad-iss': { aud: CID, iss: 'https://evil.example', exp: now() + 3600, email_verified: 'true', email: 'evil@t.com', sub: '9' },
  'expired': { aud: CID, iss: 'https://accounts.google.com', exp: now() - 60, email_verified: 'true', email: 'old@t.com', sub: '9' },
  'unverified': { aud: CID, iss: 'https://accounts.google.com', exp: now() + 3600, email_verified: 'false', email: 'noverify@t.com', sub: '9' }
};

(async () => {
  const fake = http.createServer((req, res) => {
    const tok = new URL(req.url, 'http://x').searchParams.get('id_token');
    if (tok === 'boom') { res.writeHead(500); res.end('{"error":"invalid_token"}'); return; }
    const p = PAYLOADS[tok];
    if (!p) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"invalid_token"}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(p));
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const fakeUrl = 'http://127.0.0.1:' + fake.address().port + '/tokeninfo';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-google-'));
  const s = start(PORT, dir, { GOOGLE_CLIENT_ID: CID, GOOGLE_TOKENINFO_URL: fakeUrl, SMS_PROVIDER: '' });
  try {
    if (!(await waitLog(s, /http:\/\/localhost/))) { console.error(s.log); process.exit(1); }
    const anon = new C(B), player = new C(B);

    /* 0) الإعداد */
    let r = await anon.get('/api/auth/config');
    ok('config exposes google:true and the client id', r.body.google === true && r.body.googleClientId === CID, JSON.stringify(r.body));

    /* 1) حساب موجود لكن غير مؤكد: الدخول بكلمة المرور ممنوع قبل جوجل */
    r = await player.post('/api/register', { name: 'لاعب موجود', email: 'gplayer@t.com', phone: '01055550000', password: 'Passw0rdX' });
    ok('password signup still creates an unverified account (no session)', r.status === 201 && !player.sid, r.status + ' sid=' + (player.sid || 'none'));
    ok('password login is still refused before verification', (await new C(B).post('/api/login', { email: 'gplayer@t.com', password: 'Passw0rdX' })).status === 403);

    /* 2) جوجل يُنشئ حسابًا جديدًا ويفتح جلسة */
    const g1 = new C(B);
    r = await g1.post('/api/auth/google', { credential: 'good-new' });
    ok('google creates a new player account', r.status === 200 && r.body.created === true && r.body.user.email === 'gnew@t.com', JSON.stringify(r.body).slice(0, 120));
    ok('the new account is a verified player', r.body.user.role === 'user' && r.body.user.emailVerified === true);
    ok('the google session works immediately', (await g1.get('/api/bookings/mine')).status === 200);
    const db = new DatabaseSync(path.join(dir, 'app.db'));
    const gRow = db.prepare("SELECT * FROM users WHERE email='gnew@t.com'").get();
    ok('the account has an unusable password hash', !!gRow && /^scrypt\$/.test(gRow.pass_hash) && gRow.pass_hash.length > 40);
    ok('password login cannot use a google account', (await new C(B).post('/api/login', { email: 'gnew@t.com', password: '' })).status === 401 && (await new C(B).post('/api/login', { email: 'gnew@t.com', password: 'anything' })).status === 401);

    /* 3) حساب لاعب موجود: يربط ولا يكرر */
    r = await new C(B).post('/api/auth/google', { credential: 'good-player' });
    ok('google signs in to an existing player account', r.status === 200 && r.body.created === false && r.body.user.email === 'gplayer@t.com', JSON.stringify(r.body).slice(0, 100));
    ok('no duplicate account was created', db.prepare("SELECT COUNT(*) AS n FROM users WHERE email='gplayer@t.com'").get().n === 1);
    ok('the existing account became verified', db.prepare("SELECT email_verified AS v FROM users WHERE email='gplayer@t.com'").get().v === 1);
    ok('password login works after the google verification', (await new C(B).post('/api/login', { email: 'gplayer@t.com', password: 'Passw0rdX' })).status === 200);

    /* 4) حسابات المالك: غير المؤكد يُرفض، المؤكد يدخل */
    db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified) VALUES('مالك','owner1@t.com','01111111111','owner','x',?,0)").run(Date.now());
    db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified) VALUES('مالك مؤكد','owner2@t.com','01111111112','owner','x',?,1)").run(Date.now());
    db.prepare("INSERT INTO users(name,email,phone,role,pass_hash,created_at,email_verified,status) VALUES('موقوف','susp@t.com','01111111113','user','x',?,1,'suspended')").run(Date.now());
    r = await new C(B).post('/api/auth/google', { credential: 'good-owner-unverified' });
    ok('an unverified owner account cannot be entered with google', r.status === 403 && /كلمة المرور/.test(r.body.error || ''), r.status + ' ' + (r.body && r.body.error));
    r = await new C(B).post('/api/auth/google', { credential: 'good-owner-ok' });
    ok('a verified owner account can sign in with google', r.status === 200 && r.body.user.role === 'owner', r.status + ' ' + JSON.stringify(r.body).slice(0, 80));
    r = await new C(B).post('/api/auth/google', { credential: 'good-suspended' });
    ok('a suspended account cannot sign in with google', r.status === 403);

    /* 5) رفض الرموز غير الصالحة */
    for (const [tok, label] of [['bad-aud', 'audience mismatch'], ['bad-iss', 'wrong issuer'], ['expired', 'expired token'], ['unverified', 'unverified google email'], ['boom', 'tokeninfo error'], ['nonsense', 'unknown token']]) {
      r = await new C(B).post('/api/auth/google', { credential: tok });
      ok('rejects a token with ' + label, r.status === 401 || r.status === 403, r.status + ' ' + (r.body && r.body.error));
    }
    ok('rejects an empty credential', (await new C(B).post('/api/auth/google', {})).status === 401);
    ok('rejections are logged with the reason', /\[جوجل\] رمز دخول مرفوض/.test(s.log));
    ok('no account was created for a rejected token', !db.prepare("SELECT 1 FROM users WHERE email IN ('attacker@t.com','evil@t.com','noverify@t.com')").get());
    db.close();
  } finally { s.srv.kill(); }

  /* 6) بدون GOOGLE_CLIENT_ID: الموقع يعمل والمسار معطّل */
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-google-off-'));
  const s2 = start(PORT + 500, dir2, { GOOGLE_CLIENT_ID: '', GOOGLE_TOKENINFO_URL: fakeUrl });
  try {
    await waitLog(s2, /http:\/\/localhost/);
    const c = new C('http://localhost:' + (PORT + 500));
    let r = await c.get('/api/auth/config');
    ok('config hides google when the client id is missing', r.body.google === false && r.body.googleClientId === '', JSON.stringify(r.body));
    r = await c.post('/api/auth/google', { credential: 'good-new' });
    ok('the google route answers 503 when not configured', r.status === 503, r.status + ' ' + (r.body && r.body.error));
    ok('normal signup still works without google', (await c.post('/api/register', { name: 'عادي', email: 'plain@t.com', phone: '01055551111', password: 'Passw0rdX' })).status === 201);
  } finally { s2.srv.kill(); fake.close(); }

  /* 7) زر جوجل يُرسم LTR بعرض محسوب (وإلا يتقص النص في الصفحة العربية RTL) */
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'components', 'GoogleButton.jsx'), 'utf8');
    ok('the google widget container is forced to LTR', /className="google-btn" dir="ltr"/.test(src));
    ok('the widget gets an explicit width from the container', /Math\.max\(200, Math\.min\(360/.test(src) && /style\.width = width \+ 'px'/.test(src));
    ok('the widget hides itself when it cannot render', /setFailed\(true\)/.test(src) && /onFail/.test(src));
    const css = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'styles', 'pages.css'), 'utf8');
    ok('the widget CSS keeps it centered and LTR', /\.google-btn\{[^}]*direction:ltr/.test(css) && /\.google-btn iframe\{[^}]*margin:0 auto/.test(css));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
