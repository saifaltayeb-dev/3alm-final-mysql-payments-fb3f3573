'use strict';
/* الرسائل النصية (OTP) — مسار اختياري مطفأ افتراضيًا. لا يعمل إلا عند ضبط SMS_PROVIDER،
   لأن إرسال SMS يحتاج مزودًا مدفوعًا. بدون إعداد: يُطبع الكود في سجل الخادم فقط (للتجربة) ولا يظهر للعميل.
   المزودون المدعومون:
     console  — يطبع الرسالة في السجل (تجربة/اختبار).
     webhook  — يرسل POST JSON إلى SMS_WEBHOOK_URL ليوصله أي بوابة SMS (Twilio/Vonage/مزود محلي عبر وسيط).
                الاختياري SMS_WEBHOOK_TOKEN يُرسَل كـ Authorization: Bearer. */
const NAME = () => (process.env.SMS_PROVIDER || '').trim().toLowerCase();

const PROVIDERS = {
  console: async ({ to, text }) => { console.log('[SMS → ' + to + '] ' + text); return { ok: true }; },
  webhook: async ({ to, text }) => {
    const url = (process.env.SMS_WEBHOOK_URL || '').trim();
    if (!url) throw new Error('SMS_WEBHOOK_URL غير مضبوط');
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.SMS_WEBHOOK_TOKEN) headers.Authorization = 'Bearer ' + process.env.SMS_WEBHOOK_TOKEN;
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ to, text, message: text }) });
    if (!r.ok) throw new Error('مزود الرسائل رد بـ ' + r.status);
    return { ok: true };
  }
};

const configured = () => { const n = NAME(); return !!(n && PROVIDERS[n] && (n !== 'webhook' || (process.env.SMS_WEBHOOK_URL || '').trim())); };

async function send({ to, text }) {
  if (!configured()) { console.log('[SMS غير مفعّل] لن يُرسَل إلى ' + to + ': ' + text); return { skipped: true, reason: 'not-configured' }; }
  try { return await PROVIDERS[NAME()]({ to, text }); }
  catch (e) { console.error('[SMS] ' + e.message); return { ok: false, error: e.message }; }
}

function status() {
  const n = NAME();
  if (!n) return 'غير مفعّل — التحقق بالهاتف متوقف (اضبط SMS_PROVIDER=webhook مع SMS_WEBHOOK_URL، أو console للتجربة).';
  if (!PROVIDERS[n]) return 'اسم مزود غير معروف: ' + n + ' (المتاح: console أو webhook).';
  if (!configured()) return 'SMS_PROVIDER=' + n + ' لكن إعداداته ناقصة (SMS_WEBHOOK_URL).';
  return 'مفعّل عبر المزود: ' + n;
}

module.exports = { configured, send, status, providers: Object.keys(PROVIDERS) };
