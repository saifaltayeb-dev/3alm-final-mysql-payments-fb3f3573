import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';

/* استعادة كلمة المرور: البريد الإلكتروني أو رقم الموبايل. الرد محايد دائمًا فلا نكشف إن كان الحساب موجودًا. */
const RULES = { id: [R.required] };
const OTP = { phone: [R.required, R.phone], code: [R.required] };
const isPhone = v => /^(\+?20|0)?1[0125]\d{8}$/.test(String(v || '').replace(/[\s-]/g, ''));

export default function Forgot() {
  const { t } = useI18n();
  const store = useStore();
  const v = useValidation(RULES, true), otp = useValidation(OTP, true);
  const navigate = useNavigate();
  const [sent, setSent] = useState(null), [smsOn, setSmsOn] = useState(null), [busy, setBusy] = useState(false), [ob, setOb] = useState(false);
  useEffect(() => { store.authConfig().then(c => setSmsOn(!!c.sms)).catch(() => setSmsOn(false)); }, []); // eslint-disable-line

  async function submit(e) {
    e.preventDefault();
    const r = v.validate(); if (!r.ok) return;
    const val = r.data.id.trim();
    setBusy(true);
    try {
      const res = await store.forgot(val);
      setSent({ msg: res.message, phone: isPhone(val) ? val : '' });
    } catch (err) { v.serverError(err); } finally { setBusy(false); }
  }

  async function submitOtp(e) {
    e.preventDefault();
    const r = otp.validate(); if (!r.ok) return;
    setOb(true);
    try {
      const res = await store.otpVerify(r.data.phone.trim(), r.data.code.trim());
      navigate('/reset/' + res.resetToken);
    } catch (err) { otp.serverError(err); setOb(false); }
  }

  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Account</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('استعادة كلمة المرور')}</h1>
        {!sent ? (
          <form id="forgotForm" ref={v.ref} className="form-stack" noValidate onSubmit={submit}>
            <p className="hint">{t('اكتب بريدك الإلكتروني أو رقم موبايلك، وهنبعتلك خطوات استعادة كلمة المرور.')}</p>
            <Field v={v} name="id" label="البريد الإلكتروني أو رقم الموبايل" id="fid"><input id="fid" name="id" dir="ltr" autoComplete="username" placeholder="name@example.com / 01012345678" {...v.input('id')} /></Field>
            <button className="btn-primary btn-block" type="submit" disabled={busy}>{t('إرسال')}</button>
            <p className="form-foot"><Link to="/login">{t('رجوع لتسجيل الدخول')}</Link></p>
            <FormMessage v={v} />
          </form>
        ) : (
          <div className="form-stack">
            <div className="form-msg show ok" role="status">{t(sent.msg)}</div>
            {sent.phone && (
              <form id="otpForm" ref={otp.ref} className="form-stack" noValidate onSubmit={submitOtp}>
                <h2 style={{ fontSize: '1.05rem' }}>{t('التأكيد برمز الموبايل (SMS)')}</h2>
                <p className="hint">{smsOn === false
                  ? t('خدمة رسائل الموبايل غير مفعّلة عند إدارة الموقع حاليًا، فالتأكيد بالهاتف مش متاح. لو حسابك مسجل ببريد إلكتروني، استخدم البريد.')
                  : t('لو حسابك مربوط برقم الموبايل ده، هيوصلك كود من 6 أرقام. اكتبه هنا.')}</p>
                <Field v={otp} name="phone" label="رقم الموبايل" id="ophone"><input id="ophone" name="phone" dir="ltr" defaultValue={sent.phone} {...otp.input('phone')} /></Field>
                <Field v={otp} name="code" label="الكود المرسل في رسالة SMS" id="ocode"><input id="ocode" name="code" dir="ltr" inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="000000" {...otp.input('code')} /></Field>
                <button className="btn-primary btn-block" type="submit" disabled={ob || smsOn === false}>{t('تأكيد الكود')}</button>
                <FormMessage v={otp} />
              </form>
            )}
            <p className="form-foot"><Link to="/login">{t('رجوع لتسجيل الدخول')}</Link></p>
          </div>
        )}
      </div>
    </div>
  );
}
