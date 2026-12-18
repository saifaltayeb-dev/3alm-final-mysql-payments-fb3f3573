import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useAuthRedirect } from '../components/PaymentParts';

/* نقطة عودة العميل من Paymob. تتجاهل تمامًا أي معاملات (success=true ...) في الرابط لأنها قابلة للتلاعب:
   الصفحة تسأل الخادم (الذي يتحقق من توقيع Paymob / يستعلم منه مباشرة) وتنتظر حالة نهائية، ثم تنقل العميل لصفحة النجاح أو الفشل. */
const FINAL_BAD = ['failed', 'cancelled', 'expired'];
export default function PaymentResult() {
  const { paymentId } = useParams();
  const redirect = useAuthRedirect();
  const { t } = useI18n(), store = useStore();
  const [st, setSt] = useState({ status: 'checking', tries: 0, err: '' }), [again, setAgain] = useState(0), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    (async () => {
      for (let i = 0; i < 15 && alive.current; i++) {
        try {
          const d = await api('POST', '/api/payments/' + encodeURIComponent(paymentId) + '/refresh', {});
          const s = d.payment.status;
          if (s === 'paid' || FINAL_BAD.includes(s)) { if (s === 'paid') store.refresh(); if (alive.current) setSt({ status: s, tries: i, err: '' }); return; }
          if (alive.current) setSt({ status: 'checking', tries: i, err: '' });
        } catch (e) { if (e.status === 404 || e.status === 401) { if (alive.current) setSt({ status: 'error', tries: i, err: e.message }); return; } }
        await new Promise(r => setTimeout(r, 3000));
      }
      if (alive.current) setSt(x => ({ ...x, status: 'timeout' }));
    })();
    return () => { alive.current = false; };
  }, [paymentId, again]); // eslint-disable-line
  if (redirect) return redirect;
  if (st.status === 'paid') return <Navigate replace to={'/payment/success/' + paymentId} />;
  if (FINAL_BAD.includes(st.status)) return <Navigate replace to={'/payment/failed/' + paymentId} />;
  const bad = st.status === 'error', slow = st.status === 'timeout';
  return (
    <div className="page-wrap narrow"><div className="panel pay-center" role="status" aria-live="polite">
      {bad ? <><div className="big pay-ico bad"><i className="fa-solid fa-circle-exclamation"></i></div><h2>{t('لم نعثر على هذه العملية')}</h2><p className="hint">{t(st.err)}</p></>
        : slow ? <><div className="big pay-ico warn"><i className="fa-regular fa-clock"></i></div><h2>{t('لم يصلنا تأكيد الدفع بعد')}</h2>
          <p className="hint">{t('إذا أتممت الدفع فسيظهر التأكيد في حجوزاتي خلال دقائق. لن يتم تأكيد الحجز إلا بعد التحقق من الدفع.')}</p></>
          : <><div className="pay-spinner" aria-hidden="true"></div><h2>{t('جاري التحقق من الدفع...')}</h2><p className="hint">{t('لا تغلق هذه الصفحة. نتأكد من حالة الدفع مع بوابة الدفع.')}</p></>}
      <div className="pay-actions">
        {slow && <button className="btn-primary" type="button" onClick={() => { setSt({ status: 'checking', tries: 0, err: '' }); setAgain(n => n + 1); }}>{t('تحقق مرة أخرى')}</button>}
        {(bad || slow) && <Link className="btn-secondary" to="/my-booking">{t('حجوزاتي')}</Link>}
      </div>
    </div></div>
  );
}
