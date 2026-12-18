/* تأكيد البريد بكود من 6 أرقام (الواجهة الحالية). الرابط القديم يبقى يعمل في صفحة VerifyEmail.
   الكود لا يُحفظ في المتصفح: يُرسل للخادم الذي يتحقق من التجزئة والصلاحية وعدد المحاولات. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';

export default function VerifyCodeForm({ email, password, compact }) {
  const { t } = useI18n(), store = useStore(), nav = useNavigate();
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [done, setDone] = useState(null), [left, setLeft] = useState(0), [note, setNote] = useState('');
  useEffect(() => { if (!left) return; const id = setInterval(() => setLeft(l => Math.max(0, l - 1)), 1000); return () => clearInterval(id); }, [left]);

  async function submit(e) {
    e.preventDefault(); if (busy) return;
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setErr(t('أدخل الكود المكوّن من 6 أرقام المرسل إلى بريدك')); return; }
    setBusy(true); setErr(''); setNote('');
    try {
      const r = await store.verifyEmail({ email, code: digits });
      setDone(r || { loggedIn: false });
      if (r && r.loggedIn) nav('/', { replace: true });
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }
  async function resend() {
    if (left > 0 || busy) return;
    setErr(''); setNote('');
    try { await store.resendVerification({ email, password }); setNote(t('تم إرسال كود جديد إلى بريدك. صالح 10 دقائق.')); setLeft(60); }
    catch (e2) { setErr(e2.message); if (e2.status === 429) setLeft(60); }
  }

  if (done && !done.loggedIn) return (
    <div className="form-stack">
      <div className="form-msg show ok" role="status">{t('تم تأكيد بريدك الإلكتروني بنجاح. شكرًا لك.')}</div>
      <Link className="btn-primary btn-block" to="/login" style={{ textAlign: 'center' }}>{t('تسجيل الدخول')}</Link>
    </div>
  );

  return (
    <form className="form-stack" onSubmit={submit} noValidate>
      <p className="hint">{t('بعتنالك كود من 6 أرقام على ') }<b dir="ltr">{email}</b>{t('. اكتبه هنا لتأكيد حسابك.')}</p>
      <label className="pay-label" htmlFor="verifyCode">{t('كود التأكيد')}</label>
      <input id="verifyCode" className="code-input" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
        value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" aria-describedby="codeHint" autoFocus={!compact} />
      <p className="hint" id="codeHint">{t('الكود صالح 10 دقائق ولمرة واحدة.')}</p>
      {err && <div className="field-error" role="alert">{t(err)}</div>}
      {note && <div className="form-msg show ok" role="status">{t(note)}</div>}
      <button className="btn-primary btn-block" type="submit" disabled={busy || code.length !== 6} aria-busy={busy}>{busy ? t('جارٍ التحقق...') : t('تأكيد الحساب')}</button>
      {password && <button type="button" id="resendVerify" className="btn-secondary btn-block" disabled={left > 0 || busy} onClick={resend}>
        {left > 0 ? t('إعادة الإرسال بعد ') + left + ' ' + t('ثانية') : t('إعادة إرسال الكود')}</button>}
      {!password && <p className="hint">{t('تحتاج كودًا جديدًا؟ ارجع لصفحة الدخول وأعد إرسال رسالة التأكيد.')}</p>}
    </form>
  );
}
