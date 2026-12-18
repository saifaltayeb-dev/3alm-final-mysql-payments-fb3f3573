'use strict';
/* الدخول بحساب جوجل — تدفق ID Token (بدون redirect URI، الزر بيظهر حساب جوجل ويبعت رمزًا).
   نتحقق من الرمز عبر نقطة tokeninfo الرسمية: التوقيع (على سيرفرات جوجل) + الجمهور aud + المُصدر iss + الانتهاء exp + تأكيد البريد. */
const CLIENT_ID = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
const TOKENINFO = () => (process.env.GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo').trim();
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const configured = () => !!CLIENT_ID();

async function verify(credential) {
  const id = String(credential || '').trim();
  if (!id || id.length > 4096) return { ok: false, error: 'invalid' };
  let res, text;
  try {
    res = await fetch(TOKENINFO() + '?id_token=' + encodeURIComponent(id), { signal: AbortSignal.timeout(8000) });
    text = await res.text();
  } catch (e) { return { ok: false, error: 'network', message: e.message }; }
  if (!res.ok) return { ok: false, error: 'invalid', message: String(text).slice(0, 200) };
  let p; try { p = JSON.parse(text); } catch (e) { return { ok: false, error: 'invalid' }; }
  if (p.aud !== CLIENT_ID()) return { ok: false, error: 'audience', message: 'aud=' + p.aud };
  if (!ISSUERS.includes(String(p.iss))) return { ok: false, error: 'issuer', message: 'iss=' + p.iss };
  if (!(Number(p.exp) * 1000 > Date.now())) return { ok: false, error: 'expired' };
  if (String(p.email_verified) !== 'true') return { ok: false, error: 'unverified', message: 'email=' + p.email };
  const email = String(p.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'invalid' };
  return { ok: true, email, name: String(p.name || '').trim().slice(0, 60), sub: String(p.sub || '') };
}

module.exports = { configured, verify, clientId: CLIENT_ID };
