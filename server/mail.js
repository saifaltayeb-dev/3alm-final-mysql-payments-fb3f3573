'use strict';
/* البريد الإلكتروني — يعمل بمجرد ضبط متغيرات SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
   بدونها لا يفشل الموقع: الرسالة تُطبع في سجل الخادم فقط، ويظهر سطر واضح عند التشغيل بأن البريد غير مُهيأ.
   nodemailer حزمة اختيارية (في dependencies): لو لم يُشغَّل npm install نطبع تحذيرًا ونكمل بدون إرسال. */
let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (e) { nodemailer = null; }

const HOST = () => (process.env.SMTP_HOST || '').trim();
const PORT = () => +process.env.SMTP_PORT || 587;
const FROM = () => (process.env.MAIL_FROM || process.env.SMTP_USER || '').trim();
/* ---------- المزوّدون ----------
   1) Resend  (RESEND_API_KEY)  — HTTPS، يعمل على Railway وغيره لأن المنفذ 443 مفتوح دائمًا.
   2) Brevo   (BREVO_API_KEY)   — HTTPS كذلك، ويسمح بمرسل واحد موثّق بدون دومين خاص.
   3) SMTP    (SMTP_HOST + MAIL_FROM [+ SMTP_USER/SMTP_PASS]) — يبقى كخيار احتياطي.
   بدون أي منها: الرسائل تُطبع في سجل الخادم فقط. */
const RESEND_KEY = () => (process.env.RESEND_API_KEY || '').trim();
const BREVO_KEY = () => (process.env.BREVO_API_KEY || '').trim();
const RESEND_URL = () => (process.env.RESEND_API_URL || 'https://api.resend.com/emails').trim();
const BREVO_URL = () => (process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email').trim();
const HTTP_TIMEOUT = 15000;

function provider() {
  if (RESEND_KEY()) return 'resend';
  if (BREVO_KEY()) return 'brevo';
  if (HOST() && FROM()) return 'smtp';
  return '';
}
const configured = () => !!provider();

/* يفصل "الاسم <البريد>" إلى اسم وبريد (Brevo يحتاجهما منفصلين) */
function sender() {
  const f = FROM();
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(f);
  if (m) return { name: m[1] || '3ALM ELSHABAB', email: m[2] };
  return { name: '3ALM ELSHABAB', email: f };
}

let tx = null;
function transporter() {
  if (tx) return tx;
  const port = PORT();
  tx = nodemailer.createTransport({
    host: HOST(), port,
    secure: port === 465 || process.env.SMTP_SECURE === '1',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000
  });
  return tx;
}

function logMessage(msg, why) {
  console.log('\n===== بريد لم يُرسَل (' + why + ') =====\nإلى: ' + msg.to + '\nالموضوع: ' + msg.subject + '\n' + (msg.text || '') + '\n=====================================\n');
}

/* يرسل رسالة. لا يرمي استثناءً أبدًا حتى لا يتعطل أي مسار في الموقع بسبب البريد. */
function logFailure(to, via, reason) {
  console.error('[البريد] فشل الإرسال إلى ' + to + ' عبر ' + via + ': ' + reason);
}

async function postJson(url, headers, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(HTTP_TIMEOUT)
  });
  const text = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ' — ' + String(text).replace(/\s+/g, ' ').slice(0, 400));
  return text;
}

async function sendResend(msg) {
  const text = await postJson(RESEND_URL(), { Authorization: 'Bearer ' + RESEND_KEY() },
    { from: FROM(), to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text });
  let id = ''; try { id = JSON.parse(text).id || ''; } catch (e) {}
  return { ok: true, via: 'resend', id };
}

async function sendBrevo(msg) {
  const text = await postJson(BREVO_URL(), { 'api-key': BREVO_KEY() },
    { sender: sender(), to: [{ email: msg.to }], subject: msg.subject, htmlContent: msg.html, textContent: msg.text });
  let id = ''; try { id = JSON.parse(text).messageId || ''; } catch (e) {}
  return { ok: true, via: 'brevo', id };
}

async function send(msg) {
  if (!msg || !msg.to) return { skipped: true, reason: 'no-recipient' };
  const via = provider();
  if (!via) { logMessage(msg, 'البريد غير مُهيأ'); return { skipped: true, reason: 'not-configured' }; }
  if (via === 'smtp' && !nodemailer) { logMessage(msg, 'nodemailer غير مثبت — شغّل npm install'); return { skipped: true, reason: 'nodemailer-missing' }; }
  try {
    if (via === 'resend') return await sendResend(msg);
    if (via === 'brevo') return await sendBrevo(msg);
    const r = await transporter().sendMail({ from: FROM(), to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
    return { ok: true, via: 'smtp', id: r && r.messageId };
  } catch (e) {
    logFailure(msg.to, via, e.message);
    logMessage(msg, 'فشل الإرسال');
    return { ok: false, via, error: e.message };
  }
}

function status() {
  const via = provider();
  if (!via) return 'غير مُهيأ — الرسائل تُطبع في سجل الخادم فقط. أضف RESEND_API_KEY أو BREVO_API_KEY (يعملان عبر HTTPS على Railway) أو SMTP_HOST وSMTP_PORT وSMTP_USER وSMTP_PASS وMAIL_FROM.';
  if (via === 'resend') return 'مفعّل عبر Resend (HTTPS) — المرسل: ' + FROM();
  if (via === 'brevo') return 'مفعّل عبر Brevo (HTTPS) — المرسل: ' + FROM();
  if (!nodemailer) return 'المتغيرات موجودة لكن nodemailer غير مثبت — شغّل npm install ثم أعد التشغيل.';
  return 'مفعّل عبر ' + HOST() + ':' + PORT() + ' — المرسل: ' + FROM();
}

const SITE = '3ALM ELSHABAB';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function shell({ title, lines, cta, link, expiry, note }) {
  const body = lines.map(l => '<p style="margin:0 0 12px;font-size:15px;line-height:1.9;color:#d7e8de">' + l + '</p>').join('');
  return `<!doctype html>
<html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:24px 12px;background:#07120d;font-family:'Segoe UI',Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#0d1f17;border:1px solid #1d3a2c;border-radius:16px">
<tr><td style="padding:26px 26px 8px;text-align:right">
  <div style="font-size:13px;letter-spacing:1px;color:#00e676;font-weight:700">${SITE}</div>
  <h1 style="margin:8px 0 18px;font-size:21px;line-height:1.5;color:#ffffff">${esc(title)}</h1>
  ${body}
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0"><tr><td style="border-radius:10px;background:#00e676">
    <a href="${esc(link)}" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:700;color:#07120d;text-decoration:none;border-radius:10px">${esc(cta)}</a>
  </td></tr></table>
  <p style="margin:0 0 8px;font-size:13px;line-height:1.8;color:#8fb3a2">${esc(expiry)}</p>
  <p style="margin:0 0 8px;font-size:12px;line-height:1.8;color:#7d9c8d;word-break:break-all">لو الزر مش شغال، افتح الرابط ده:<br><a href="${esc(link)}" style="color:#00e676">${esc(link)}</a></p>
  <p style="margin:14px 0 0;font-size:12px;line-height:1.8;color:#7d9c8d">${esc(note)}</p>
</td></tr>
<tr><td style="padding:14px 26px 22px;border-top:1px solid #1d3a2c;text-align:right">
  <p style="margin:0;font-size:11px;color:#5f7d6f">${SITE} — حجز ملاعب كرة القدم في سوهاج</p>
</td></tr></table></body></html>`;
}

function verify({ name, link, hours }) {
  const title = 'أكّد بريدك الإلكتروني';
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'تم إنشاء حسابك في ' + SITE + '. اضغط الزر التالي لتأكيد بريدك الإلكتروني.',
    'التأكيد بيخليك تستقبل رسائل الحجز وتقدر تستعيد كلمة المرور لو نسيتها. الحجز شغال عادي قبل التأكيد كمان.'
  ];
  const expiry = 'الرابط صالح لمدة ' + (hours || 24) + ' ساعة، وللاستخدام مرة واحدة.', note = 'لو مش أنت اللي عملت الحساب، تجاهل الرسالة دي.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, cta: 'تأكيد البريد الإلكتروني', link, expiry, note }),
    text: title + '\n\n' + lines.join('\n') + '\n\n' + link + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

/* كود تأكيد البريد (6 أرقام) — الواجهة الحالية. الرابط يبقى في الرسالة كمسار احتياطي. */
function verifyCode({ name, code, link, minutes }) {
  const title = 'أكّد بريدك الإلكتروني';   // نفس موضوع الرسالة السابق حتى لا تتغير توقعات المستخدمين أو الاختبارات
  const box = '<div style="margin:6px 0 16px;padding:16px;border-radius:12px;background:#07120d;border:1px solid #1d3a2c;text-align:center">'
    + '<div style="font-size:32px;letter-spacing:10px;font-weight:800;color:#00e676;font-family:Consolas,monospace;direction:ltr">' + esc(code) + '</div></div>';
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'اكتب الكود التالي في صفحة التأكيد لإكمال تسجيل حسابك في ' + SITE + ':',
    box,
    'الكود صالح ' + (minutes || 10) + ' دقائق ولمرة واحدة. لو طلبت كودًا جديدًا، هذا الكود يتوقف عن العمل.'
  ];
  const expiry = 'لو مش أنت اللي عملت الحساب، تجاهل الرسالة دي.', note = 'التأكيد بيخليك تستعيد كلمة المرور لو نسيتها وتستقبل رسائل الحجز.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, cta: 'أو افتح صفحة التأكيد', link, expiry, note }),
    text: title + '\n\n' + 'أهلًا ' + (name || '') + '،\n' + 'كود تأكيد بريدك في ' + SITE + ': ' + code + '\n'
      + 'صالح ' + (minutes || 10) + ' دقائق ولمرة واحدة.\n\n' + 'أو افتح: ' + link + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

function reset({ name, link, minutes }) {
  const title = 'استعادة كلمة المرور';
  const lines = [
    'أهلًا ' + esc(name || '') + '،',
    'وصلنا طلب لتعيين كلمة مرور جديدة لحسابك في ' + SITE + '. اضغط الزر التالي واكتب كلمة المرور الجديدة.',
    'مش هيحصل أي تغيير قبل ما تضغط الزر وتكمّل الخطوات.'
  ];
  const expiry = 'الرابط صالح لمدة ' + (minutes || 30) + ' دقيقة، وللاستخدام مرة واحدة.', note = 'لو مش أنت اللي طلبت ده، تجاهل الرسالة وكلمة مرورك الحالية زي ما هي.';
  return {
    subject: title + ' — ' + SITE,
    html: shell({ title, lines, cta: 'تعيين كلمة مرور جديدة', link, expiry, note }),
    text: title + '\n\n' + lines.join('\n') + '\n\n' + link + '\n\n' + expiry + '\n' + note + '\n\n' + SITE
  };
}

module.exports = { configured, provider, send, status, templates: { verify, verifyCode, reset }, _logMessage: logMessage };
