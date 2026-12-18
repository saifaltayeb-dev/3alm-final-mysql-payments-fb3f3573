import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import Seo from '../components/Seo';
import { useStore } from '../context/StoreContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import GoogleButton from '../components/GoogleButton';
import { safeNext } from '../utils/format';

const RULES = { email: [R.required, R.email], password: [R.required] };

export default function Login() {
  const { t } = useI18n();
  const { me, login, resendVerification, googleLogin, authConfig } = useStore();
  const [gcfg, setGcfg] = useState({ on: false, id: '' });
  const [gFail, setGFail] = useState(false);
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const v = useValidation(RULES, true);
  const [busy, setBusy] = useState(false);
  const [need, setNeed] = useState(null);          // { email, password, msg } — الحساب موجود لكن البريد غير مؤكد
  const [rs, setRs] = useState({ busy: false, note: '' });
  const [initialMe] = useState(me);                // إن كان مسجّلًا عند الدخول للصفحة نحوّله فورًا (كما في الأصل)
  useEffect(() => { authConfig().then(c => { if (c && c.google && c.googleClientId) setGcfg({ on: true, id: c.googleClientId }); }).catch(() => {}); }, []); // eslint-disable-line
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { if (sp.get('verified') === '1') v.message('ok', 'تم تأكيد بريدك الإلكتروني. سجّل الدخول الآن.'); }, []); // eslint-disable-line
  const dest = u => safeNext(sp.get('next')) || (u && u.role === 'owner' ? '/owner-dashboard' : '/');
  if (initialMe) return <Navigate replace to={dest(initialMe)} />;

  async function submit(e) {
    e.preventDefault();
    const r = v.validate();
    if (!r.ok) { v.message('err', 'يرجى تصحيح الحقول المحددة'); return; }
    setBusy(true); setNeed(null); setRs({ busy: false, note: '' });
    try {
      const u = await login(r.data.email, r.data.password);
      v.message('ok', 'تم تسجيل الدخول بنجاح، جارٍ التحويل...');
      timer.current = setTimeout(() => navigate(dest(u)), 700);
    } catch (err) {
      setBusy(false);
      if (err.needVerify) { setNeed({ email: r.data.email.trim(), password: r.data.password, msg: err.message }); return; }
      v.serverError(err);
    }
  }

  async function onGoogle(credential) {
    setBusy(true);
    try { const u = await googleLogin(credential); v.message('ok', 'تم تسجيل الدخول بحساب جوجل، جارٍ التحويل...'); timer.current = setTimeout(() => navigate(dest(u)), 700); }
    catch (err) { setBusy(false); v.serverError(err); }
  }

  async function resend() {
    setRs({ busy: true, note: '' });
    try { await resendVerification({ email: need.email, password: need.password }); setRs({ busy: false, note: 'تم إرسال رسالة تأكيد جديدة إلى بريدك. راجع البريد (وشوف Spam كمان).' }); }
    catch (e) { setRs({ busy: false, note: e.message }); }
  }

  return (
    <div className="page-wrap narrow">
      <Seo title="تسجيل الدخول — عالم الشباب" description="سجّل الدخول لحسابك في عالم الشباب لحجز ملاعب كرة القدم في سوهاج." canonical="/login" robots="noindex,nofollow" />
      <div className="panel">
        <p className="section-label">Welcome back</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('تسجيل الدخول')}</h1>
        {need && <div id="needVerify" className="verify-block">
          <div className="form-msg show err" role="alert">{t(need.msg)}</div>
          <button type="button" id="resendVerify" className="btn-secondary btn-block" disabled={rs.busy} onClick={resend}>{t('إعادة إرسال رسالة التأكيد')}</button>
          {rs.note && <p className="hint" role="status">{t(rs.note)}</p>}
        </div>}
        <form id="loginForm" ref={v.ref} className="form-stack" noValidate onSubmit={submit}>
          <Field v={v} name="email" label="البريد الإلكتروني" id="lemail"><input id="lemail" name="email" type="email" autoComplete="email" dir="ltr" placeholder="name@example.com" {...v.input('email')} /></Field>
          <Field v={v} name="password" label="كلمة المرور" id="lpass"><input id="lpass" name="password" type="password" autoComplete="current-password" dir="ltr" {...v.input('password')} /></Field>
          <button className="btn-primary btn-block" type="submit" disabled={busy}>{t('دخول')}</button>
          {gcfg.on && !gFail && <div className="auth-sep"><span>{t('أو')}</span></div>}
          {gcfg.on && !gFail && <GoogleButton clientId={gcfg.id} onCredential={onGoogle} onFail={() => setGFail(true)} />}
          <p className="form-foot"><Link to="/forgot">{t('نسيت كلمة المرور؟')}</Link></p>
          <p className="form-foot">{t('ليس لديك حساب؟ ')}<Link to="/register">{t('أنشئ حسابًا')}</Link></p>
          <FormMessage v={v} />
        </form>
      </div>
    </div>
  );
}
