import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R, sameAs } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';

/* صفحة تعيين كلمة مرور جديدة بعد فتح رابط الاستعادة من البريد. الرابط صالح 30 دقيقة ولمرة واحدة. */
const RULES = { password: [R.required, R.password], confirm: [R.required, sameAs('password')] };

export default function Reset() {
  const { t } = useI18n();
  const store = useStore();
  const { token } = useParams();
  const navigate = useNavigate();
  const v = useValidation(RULES, true);
  const [info, setInfo] = useState({ loading: true }), [done, setDone] = useState(false), [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    store.resetInfo(token).then(r => { if (alive) setInfo({ loading: false, valid: !!r.valid, minutes: r.minutes || 0 }); })
      .catch(() => { if (alive) setInfo({ loading: false, valid: false }); });
    return () => { alive = false; };
  }, [token]); // eslint-disable-line

  async function submit(e) {
    e.preventDefault();
    const r = v.validate(); if (!r.ok) return;
    setBusy(true);
    try { await store.resetPassword(token, r.data.password); setDone(true); }
    catch (err) { v.serverError(err); setBusy(false); }
  }

  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Account</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('تعيين كلمة مرور جديدة')}</h1>
        {info.loading ? <p className="hint">{t('جارٍ التحقق من الرابط...')}</p>
          : done ? (
            <div className="form-stack">
              <div className="form-msg show ok" role="status">{t('تم تغيير كلمة المرور. تقدر تسجل الدخول بكلمة المرور الجديدة.')}</div>
              <button className="btn-primary btn-block" type="button" onClick={() => navigate('/login')}>{t('تسجيل الدخول')}</button>
            </div>
          ) : !info.valid ? (
            <div className="form-stack">
              <div className="form-msg show err" role="alert">{t('رابط استعادة كلمة المرور غير صالح أو انتهى. اطلب رابطًا جديدًا.')}</div>
              <Link className="btn-primary btn-block" to="/forgot" style={{ textAlign: 'center' }}>{t('اطلب رابطًا جديدًا')}</Link>
            </div>
          ) : (
            <form id="resetForm" ref={v.ref} className="form-stack" noValidate onSubmit={submit}>
              <p className="hint">{t('اكتب كلمة المرور الجديدة. الرابط صالح لمدة')} {info.minutes} {t('دقيقة.')}</p>
              <Field v={v} name="password" label="كلمة المرور الجديدة" id="rnpw"><input id="rnpw" name="password" type="password" dir="ltr" autoComplete="new-password" {...v.input('password')} /><span className="hint">{t('8 أحرف على الأقل، وبها حرف كبير وحرف صغير ورقم.')}</span></Field>
              <Field v={v} name="confirm" label="تأكيد كلمة المرور" id="rnpw2"><input id="rnpw2" name="confirm" type="password" dir="ltr" autoComplete="new-password" {...v.input('confirm')} /></Field>
              <button className="btn-primary btn-block" type="submit" disabled={busy}>{t('حفظ كلمة المرور الجديدة')}</button>
              <p className="hint">{t('بعد الحفظ هيتم تسجيل الخروج من كل الأجهزة، وتدخل بكلمة المرور الجديدة.')}</p>
              <FormMessage v={v} />
            </form>
          )}
      </div>
    </div>
  );
}
