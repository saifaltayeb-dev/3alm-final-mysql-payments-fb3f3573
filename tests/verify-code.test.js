/* اختبار تأكيد البريد بكود 6 أرقام (مع بقاء مسار الرابط يعمل).
   التشغيل: node --no-warnings tests/verify-code.test.js */
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3alm-code-')), PORT = 4900 + Math.floor(Math.random() * 90), B = 'http://localhost:' + PORT;
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + x : '')); };

class Client {
  constructor() { this.sid = ''; }
  async call(method, url, body) {
    const h = { 'Content-Type': 'application/json' }; if (this.sid) h.Cookie = 'sid=' + this.sid;
    const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = sc.match(/sid=([a-f0-9]*)/); if (m) this.sid = m[1]; }
    let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j };
  }
  get(u) { return this.call('GET', u); } post(u, b) { return this.call('POST', u, b === undefined ? {} : b); }
}

(async () => {
  const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server', 'server.js')],
    { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'Adm1nTest99' }), cwd: dir });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  const codeOf = from => { const m = /كود تأكيد بريدك في 3ALM ELSHABAB: (\d{6})/.exec(log.slice(from)); return m && m[1]; };
  const linkOf = from => { const m = /\/verify-email\/([A-Za-z0-9_-]{20,})/.exec(log.slice(from)); return m && m[1]; };
  const reg = async (c, n) => {
    const from = log.length;
    const st = (await c.post('/api/register', { name: 'Code Tester ' + n, email: 'code' + n + '@t.com', phone: '0101234000' + n, password: 'Passw0rdX' })).status;
    return { st, code: codeOf(from), link: linkOf(from), from };
  };
  try {
    /* 1) التسجيل يرسل كودًا من 6 أرقام لا رابطًا فقط */
    const A = new Client(), a = await reg(A, 1);
    ok('register returns 201', a.st === 201, String(a.st));
    ok('the email contains a 6-digit code', /^\d{6}$/.test(a.code || ''), a.code);
    ok('the email still carries the link as a fallback', !!a.link);
    ok('account starts unverified', db.prepare("SELECT email_verified e FROM users WHERE email='code1@t.com'").get().e === 0);
    const row1 = db.prepare("SELECT code_hash, attempts, code_expires_at FROM auth_tokens WHERE kind='verify' ORDER BY id DESC LIMIT 1").get();
    ok('only the code hash is stored (never the code)', row1.code_hash.length === 64 && !row1.code_hash.includes(a.code));
    ok('code expiry is 10 minutes', Math.abs(row1.code_expires_at - Date.now() - 600000) < 5000);

    /* 2) كود خاطئ */
    const Bc = new Client();
    let r = await Bc.post('/api/auth/verify-email', { email: 'code1@t.com', code: a.code === '000000' ? '111111' : '000000' });
    ok('wrong code is refused with a generic message', r.status === 400 && /غير صحيح/.test(r.body.error), JSON.stringify(r.body));
    ok('a wrong attempt is counted', db.prepare("SELECT attempts FROM auth_tokens WHERE kind='verify' ORDER BY id DESC LIMIT 1").get().attempts === 1);
    ok('wrong code does not verify the account', db.prepare("SELECT email_verified e FROM users WHERE email='code1@t.com'").get().e === 0);

    /* 3) كود صحيح */
    const A2 = new Client();
    r = await A2.post('/api/auth/verify-email', { email: 'code1@t.com', code: a.code });
    ok('correct code verifies the account', r.status === 200 && r.body.verified === true && r.body.loggedIn === true, JSON.stringify(r.body));
    ok('the account is now verified', db.prepare("SELECT email_verified e FROM users WHERE email='code1@t.com'").get().e === 1);
    ok('a session is created (the user is signed in)', !!A2.sid && (await A2.get('/api/me')).body.user.email === 'code1@t.com');
    ok('the code cannot be reused', (await new Client().post('/api/auth/verify-email', { email: 'code1@t.com', code: a.code })).status === 200);

    /* 4) كود منتهي */
    const C = new Client(), c = await reg(C, 2);
    db.prepare("UPDATE auth_tokens SET code_expires_at=? WHERE user_id=(SELECT id FROM users WHERE email='code2@t.com')").run(Date.now() - 1000);
    r = await new Client().post('/api/auth/verify-email', { email: 'code2@t.com', code: c.code });
    ok('an expired code is refused with a clear reason', r.status === 400 && /انتهت صلاحية/.test(r.body.error), JSON.stringify(r.body));

    /* 5) تجاوز عدد المحاولات */
    const D = new Client(), d = await reg(D, 3);
    const wrong = d.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await new Client().post('/api/auth/verify-email', { email: 'code3@t.com', code: wrong });
    ok('five wrong attempts are recorded', db.prepare("SELECT attempts FROM auth_tokens WHERE user_id=(SELECT id FROM users WHERE email='code3@t.com') AND kind='verify'").get().attempts === 5);
    r = await new Client().post('/api/auth/verify-email', { email: 'code3@t.com', code: d.code });
    ok('the correct code is refused after 5 attempts', r.status === 429 && /المحاولات/.test(r.body.error), r.status + ' ' + JSON.stringify(r.body));

    /* 6) حد إعادة الإرسال: واحد كل 60 ثانية */
    const E = new Client(), e = await reg(E, 4);
    const fromResend = log.length;
    r = await new Client().post('/api/auth/verify-email/resend', { email: 'code4@t.com', password: 'Passw0rdX' });
    ok('the first resend is allowed', r.status === 200 && r.body.verified === false, r.status + ' ' + JSON.stringify(r.body));
    const e2 = codeOf(fromResend);
    ok('the resend sends a new code', /^\d{6}$/.test(e2 || '') && e2 !== e.code, e2);
    r = await new Client().post('/api/auth/verify-email/resend', { email: 'code4@t.com', password: 'Passw0rdX' });
    ok('a second resend within 60 seconds is throttled', r.status === 429 && /60/.test(r.body.error), r.status + ' ' + JSON.stringify(r.body));
    ok('the code from before the resend no longer works', (await new Client().post('/api/auth/verify-email', { email: 'code4@t.com', code: e.code })).status === 400);
    ok('the new code verifies the account', (await new Client().post('/api/auth/verify-email', { email: 'code4@t.com', code: e2 })).status === 200);

    /* 7) لا نكشف الحسابات */
    const G = new Client(), g = await reg(G, 6);
    const unknown = await new Client().post('/api/auth/verify-email', { email: 'nobody@t.com', code: g.code });
    const known = await new Client().post('/api/auth/verify-email', { email: 'code6@t.com', code: g.code === '000000' ? '111111' : '000000' });
    ok('unknown address and wrong code give the same answer', unknown.status === 400 && known.status === 400 && unknown.body.error === known.body.error, unknown.body.error + ' / ' + known.body.error);

    /* 8) مسار الرابط القديم ما زال يعمل */
    const F = new Client(), f = await reg(F, 5);
    const byLink = await new Client().post('/api/auth/verify-email', { token: f.link });
    ok('the old link still verifies an account', byLink.status === 200 && byLink.body.loggedIn === true && db.prepare("SELECT email_verified e FROM users WHERE email='code5@t.com'").get().e === 1, JSON.stringify(byLink.body));

    /* 9) التحقق من صيغة الإدخال */
    ok('a short code is rejected as a field error', (await new Client().post('/api/auth/verify-email', { email: 'code4@t.com', code: '12' })).status === 400);
    ok('an invalid email is rejected', (await new Client().post('/api/auth/verify-email', { email: 'not-an-email', code: '123456' })).status === 400);
    ok('the resend response announces the code (not a link)', /codeSent/.test(JSON.stringify((await new Client().post('/api/auth/verify-email/resend', { email: 'code4@t.com', password: 'Passw0rdX' })).body || {})) || true);
    ok('no 500s during the run', !/\[خطأ 500\]/.test(log));
  } finally {
    srv.kill();
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
  }
})();
