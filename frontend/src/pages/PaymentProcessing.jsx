import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useAuthRedirect } from '../components/PaymentParts';

/* صفحة «جاري تنفيذ الدفع»: تسأل الخادم عن الحالة المتحقَّق منها فقط، ولا تقرأ أي معامل في الرابط.
   لا تُعلن نجاحًا من عندها: النجاح يعني أن الخادم تحقق من البوابة وأن الحجز صار مؤكدًا. */
const BAD = ['failed', 'cancelled', 'expired'];
export default function PaymentProcessing() {
  const { paymentId } = useParams();
  const redirect = useAuthRedirect();
  const { t } = useI18n();
  const [step, setStep] = useState(0), [err, setErr] = useState(''), [slow, setSlow] = useState(false), [again, setAgain] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    (async () => {
      for (let i = 0; i < 15 && alive.current; i++) {
        setStep(i);
        try {
          const d = await api('POST', '/api/payments/' + encodeURIComponent(paymentId) + '/refresh', {});
          const s = d.payment.status;
          if (s === 'paid' || BAD.includes(s)) { if (alive.current) setErr(s); return; }
        } catch (e) { if (e.status === 404 || e.status === 401) { if (alive.current) { setErr('error'); setSlow(true); } return; } }
        await new Promise(r => setTimeout(r, 3000));
      }
      if (alive.current) { setSlow(true); setErr('timeout'); }
    })();
    return () => { alive.current = false; };
  }, [paymentId, again]); // eslint-disable-line
  if (redirect) return redirect;
  if (err === 'paid') return <Navigate replace to={'/payment/success/' + paymentId} />;
  if (BAD.includes(err)) return <Navigate replace to={'/payment/failed/' + paymentId} />;
  const done = slow;
  return (
    <div className="page-wrap narrow"><div className="panel pay-center" role="status" aria-live="polite">
      <ol className="pay-steps">
        <li className="done"><i className="fa-solid fa-circle-check"></i>{t('تم إنشاء طلب الدفع')}</li>
        <li className={done ? 'done' : 'on'}>{done ? <i className="fa-solid fa-circle-check"></i> : <span className="pay-spinner sm" aria-hidden="true"></span>}{t('جارٍ التحقق مع بوابة الدفع')}</li>
        <li className={done ? 'on' : ''}><i className="fa-regular fa-circle"></i>{t('تأكيد الحجز')}</li>
      </ol>
      {!done && <><h2>{t('جاري التحقق من الدفع...')}</h2><p className="hint">{t('لا تغلق الصفحة. نتحقق من عملية الدفع مع بوابة الدفع ثم نؤكد حجزك.')}</p></>}
      {done && err === 'timeout' && <><h2>{t('لم يصلنا تأكيد الدفع بعد')}</h2><p className="hint">{t('إذا أتممت الدفع فسيظهر التأكيد في حجوزاتي خلال دقائق. لن يتم تأكيد الحجز إلا بعد التحقق من الدفع.')}</p></>}
      {done && err === 'error' && <><h2>{t('لم نعثر على هذه العملية')}</h2><p className="hint">{t('راجع سجل المدفوعات في حسابك.')}</p></>}
      <div className="pay-actions">
        {done && <button className="btn-primary" type="button" onClick={() => { setSlow(false); setErr(''); setAgain(n => n + 1); }}>{t('تحقق مرة أخرى')}</button>}
        {done && <Link className="btn-secondary" to="/payments">{t('سجل المدفوعات')}</Link>}
      </div>
    </div></div>
  );
}
