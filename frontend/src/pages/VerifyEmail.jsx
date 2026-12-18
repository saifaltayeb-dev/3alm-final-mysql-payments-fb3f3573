import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import VerifyCodeForm from '../components/VerifyCodeForm';

/* تأكيد البريد: بلا رمز في الرابط ⇒ شاشة الكود (الواجهة الحالية). برمز ⇒ مسار الرابط القديم كما هو. */
export default function VerifyEmail() {
  const { t } = useI18n();
  const store = useStore();
  const { token } = useParams();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const [st, setSt] = useState({ state: 'loading' });
  const email = sp.get('email') || (store.me && store.me.email) || '';
  const codeMode = !token;

  useEffect(() => {
    if (codeMode) return undefined;
    let alive = true, t;
    store.verifyEmail(token)
      .then(r => {
        if (!alive) return;
        setSt({ state: 'ok', loggedIn: !!(r && r.loggedIn) });
        if (r && r.loggedIn) t = setTimeout(() => navigate('/', { replace: true }), 2400);   // التأكيد بيدخّله حسابك على طول
      })
      .catch(e => { if (alive) setSt({ state: 'err', msg: e.message }); });
    return () => { alive = false; clearTimeout(t); };
  }, [token]); // eslint-disable-line

  if (codeMode) return (
    <div className="page-wrap narrow">
      <div className="panel" id="verifySent">
        <p className="section-label">Account</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('تأكيد البريد الإلكتروني')}</h1>
        {email
          ? <VerifyCodeForm email={email} password={undefined} />
          : <div className="form-stack"><p className="hint">{t('افتح الرابط من رسالة التأكيد، أو سجّل الدخول ثم اطلب كودًا جديدًا من صفحة حسابك.')}</p>
              <Link className="btn-primary btn-block" to="/login" style={{ textAlign: 'center' }}>{t('تسجيل الدخول')}</Link></div>}
      </div>
    </div>
  );
  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Account</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('تأكيد البريد الإلكتروني')}</h1>
        {st.state === 'loading' && <p className="hint">{t('جارٍ التحقق من الرابط...')}</p>}
        {st.state === 'ok' && (
          <div className="form-stack">
            <div className="form-msg show ok" role="status">{st.loggedIn ? t('تم تأكيد بريدك الإلكتروني ودخلت حسابك. جارٍ التحويل...') : t('تم تأكيد بريدك الإلكتروني بنجاح. شكرًا لك.')}</div>
            <Link className="btn-primary btn-block" to={st.loggedIn ? '/' : '/login'} style={{ textAlign: 'center' }}>{st.loggedIn ? t('ادخل الموقع الآن') : t('تسجيل الدخول')}</Link>
          </div>
        )}
        {st.state === 'err' && (
          <div className="form-stack">
            <div className="form-msg show err" role="alert">{t(st.msg)}</div>
            <Link className="btn-primary btn-block" to={store.me ? '/profile' : '/login'} style={{ textAlign: 'center' }}>{store.me ? t('اطلب رسالة جديدة من حسابك') : t('تسجيل الدخول')}</Link>
          </div>
        )}
      </div>
    </div>
  );
}
