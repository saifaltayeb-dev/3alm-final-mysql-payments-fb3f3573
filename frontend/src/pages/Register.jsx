import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import Seo from '../components/Seo';
import { useStore } from '../context/StoreContext';
import { useValidation, R, sameAs } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import GoogleButton from '../components/GoogleButton';
import VerifyCodeForm from '../components/VerifyCodeForm';
import { safeNext } from '../utils/format';

const RULES = { name: [R.required, R.min(3)], email: [R.required, R.email], phone: [R.required, R.phone], password: [R.required, R.password], confirm: [R.required, sameAs('password')] };

export default function Register() {
  const { t } = useI18n();
  const { me, register, resendVerification, googleLogin, authConfig } = useStore();
  const [gcfg, setGcfg] = useState({ on: false, id: '' });
  const [gFail, setGFail] = useState(false);
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const v = useValidation(RULES, true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);          // { email, password } بعد إنشاء الحساب (قبل تأكيد البريد)
  const [rs, setRs] = useState({ busy: false, note: '' });
  const [initialMe] = useState(me);
  useEffect(() => { authConfig().then(c => { if (c && c.google && c.googleClientId) setGcfg({ on: true, id: c.googleClientId }); }).catch(() => {}); }, []); // eslint-disable-line
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  const dest = u => safeNext(sp.get('next')) || (u && u.role === 'owner' ? '/owner-dashboard' : '/');
  if (initialMe) return <Navigate replace to={dest(initialMe)} />;

  async function submit(e) {
    e.preventDefault();
    const r = v.validate();
    if (!r.ok) { v.message('err', 'يرجى تصحيح الحقول المحددة'); return; }
    setBusy(true);
    try {
      await register(r.data);
      setSent({ email: r.data.email.trim(), password: r.data.password });   // التأكيد مطلوب قبل الدخول، فلا جلسة الآن
    } catch (err) { v.serverError(err); setBusy(false); }
  }

  async function onGoogle(credential) {
    setBusy(true);
    try { const u = await googleLogin(credential); v.message('ok', 'تم إنشاء حسابك بحساب جوجل، جارٍ التحويل...'); timer.current = setTimeout(() => navigate(dest(u)), 700); }
    catch (err) { setBusy(false); v.serverError(err); }
  }

  async function resend() {
    setRs({ busy: true, note: '' });
    try { await resendVerification({ email: sent.email, password: sent.password }); setRs({ busy: false, note: 'تم إرسال رسالة تأكيد جديدة إلى بريدك.' }); }
    catch (e) { setRs({ busy: false, note: e.message }); }
  }

  if (sent) return (
    <div className="page-wrap narrow">
      <Seo title="إنشاء حساب — عالم الشباب" description="أنشئ حسابك في عالم الشباب واحجز ملعبك في سوهاج." canonical="/register" robots="noindex,nofollow" />
      <div className="panel" id="verifySent">
        <p className="section-label">Almost there</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('أكد بريدك الإلكتروني')}</h1>
        <div className="form-stack">
          <div className="form-msg show ok" role="status">{t('تم إنشاء الحساب. بعتنالك كود من 6 أرقام على البريد:')} <b dir="ltr">{sent.email}</b></div>
          <VerifyCodeForm email={sent.email} password={sent.password} compact />
          <p className="hint">{t('لو مش لاقي الرسالة، شوف مجلد الرسائل غير المرغوب فيها (Spam).')}</p>
          <p className="form-foot">{t('غلطت في البريد؟ ')}<button type="button" className="link-btn" onClick={() => { setSent(null); setBusy(false); }}>{t('عدّل بياناتك')}</button></p>
          <p className="form-foot">{t('عندك حساب بالفعل؟ ')}<Link to="/login">{t('سجّل الدخول')}</Link></p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Join us</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('إنشاء حساب جديد')}</h1>
        <form id="registerForm" ref={v.ref} className="form-stack" noValidate onSubmit={submit}>
          <Field v={v} name="name" label="الاسم الكامل" id="rname"><input id="rname" name="name" autoComplete="name" placeholder={t('مثال: أحمد محمد')} {...v.input('name')} /></Field>
          <Field v={v} name="email" label="البريد الإلكتروني" id="remail"><input id="remail" name="email" type="email" autoComplete="email" dir="ltr" placeholder="name@example.com" {...v.input('email')} /><span className="hint">{t('هنبعتلك رسالة تأكيد على البريد ده، ولازم تأكدها قبل الدخول.')}</span></Field>
          <Field v={v} name="phone" label="رقم الموبايل" id="rphone"><input id="rphone" name="phone" type="tel" autoComplete="tel" dir="ltr" placeholder="01012345678" {...v.input('phone')} /></Field>
          <Field v={v} name="password" label="كلمة المرور" id="rpass"><input id="rpass" name="password" type="password" autoComplete="new-password" dir="ltr" {...v.input('password')} /><span className="hint">{t('8 أحرف على الأقل، وبها حرف كبير وحرف صغير ورقم.')}</span></Field>
          <Field v={v} name="confirm" label="تأكيد كلمة المرور" id="rpass2"><input id="rpass2" name="confirm" type="password" autoComplete="new-password" dir="ltr" {...v.input('confirm')} /></Field>
          <button className="btn-primary btn-block" type="submit" disabled={busy}>{t('إنشاء الحساب')}</button>
          {gcfg.on && !gFail && <div className="auth-sep"><span>{t('أو')}</span></div>}
          {gcfg.on && !gFail && <GoogleButton clientId={gcfg.id} onCredential={onGoogle} onFail={() => setGFail(true)} />}
          <p className="form-foot">{t('لديك حساب بالفعل؟ ')}<Link to="/login">{t('سجّل الدخول')}</Link></p>
          <FormMessage v={v} />
        </form>
      </div>
    </div>
  );
}
