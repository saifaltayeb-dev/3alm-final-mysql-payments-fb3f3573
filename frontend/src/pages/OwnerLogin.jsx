import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import { safeNext } from '../utils/format';

const RULES = { email: [R.required, R.email], password: [R.required] };

export default function OwnerLogin() {
  const { t } = useI18n();
  const { me, login } = useStore();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const v = useValidation(RULES, true);
  const [busy, setBusy] = useState(false);
  const [initialMe] = useState(me);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (initialMe) return <Navigate replace to={initialMe.role === 'owner' ? '/owner-dashboard' : '/'} />;

  async function submit(e) {
    e.preventDefault();
    const r = v.validate();
    if (!r.ok) { v.message('err', 'يرجى تصحيح الحقول المحددة'); return; }
    setBusy(true);
    try {
      await login(r.data.email, r.data.password, 'owner');
      v.message('ok', 'تم تسجيل الدخول بنجاح، جارٍ التحويل...');
      timer.current = setTimeout(() => navigate(safeNext(sp.get('next')) || '/owner-dashboard'), 700);
    } catch (err) { v.serverError(err); setBusy(false); }
  }

  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Stadium Owners</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('دخول أصحاب الملاعب')}</h1>
        <form id="ownerLoginForm" ref={v.ref} className="form-stack" noValidate onSubmit={submit}>
          <Field v={v} name="email" label="البريد الإلكتروني" id="olemail"><input id="olemail" name="email" type="email" autoComplete="email" dir="ltr" {...v.input('email')} /></Field>
          <Field v={v} name="password" label="كلمة المرور" id="olpass"><input id="olpass" name="password" type="password" autoComplete="current-password" dir="ltr" {...v.input('password')} /></Field>
          <button className="btn-primary btn-block" type="submit" disabled={busy}>{t('دخول')}</button>
          <p className="form-foot">{t('لديك كود تفعيل ولم تسجّل بعد؟ ')}<Link to="/owner-register">{t('سجّل ملعبك')}</Link></p>
          <p className="form-foot">{t('لست صاحب ملعب؟ ')}<Link to="/login">{t('دخول المستخدمين')}</Link></p>
          <FormMessage v={v} />
        </form>
      </div>
    </div>
  );
}
