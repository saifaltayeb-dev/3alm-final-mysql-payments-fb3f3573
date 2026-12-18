/* عودة العميل من Paymob بعد دفع الاشتراك. لا نثق بأي معامل في الرابط: نسأل الخادم (الذي يستعلم من Paymob)
   حتى تصل حالة نهائية، ثم نعرض النتيجة. */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';

const BAD = ['failed', 'cancelled', 'expired'];
export default function SubscriptionResult() {
  const { paymentId } = useParams();
  const { t, dateLabel } = useI18n(), store = useStore();
  const [st, setSt] = useState({ status: 'checking', sub: null, slow: false }), [again, setAgain] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    (async () => {
      for (let i = 0; i < 12 && alive.current; i++) {
        try {
          const d = await api('POST', '/api/subscriptions/payments/' + encodeURIComponent(paymentId) + '/refresh', {});
          if (d.payment.status === 'paid') { if (alive.current) setSt({ status: 'paid', sub: d.subscription, slow: false }); store.refresh(); return; }
          if (BAD.includes(d.payment.status)) { if (alive.current) setSt({ status: d.payment.status, sub: null, slow: false }); return; }
        } catch (e) { if (e.status === 404 || e.status === 401) { if (alive.current) setSt({ status: 'error', sub: null, slow: true }); return; } }
        await new Promise(r => setTimeout(r, 3000));
      }
      if (alive.current) setSt({ status: 'timeout', sub: null, slow: true });
    })();
    return () => { alive.current = false; };
  }, [paymentId, again]); // eslint-disable-line
  return (
    <div className="page-wrap narrow"><div className="panel pay-center" role="status" aria-live="polite">
      {st.status === 'paid' ? <>
        <div className="big"><i className="fa-solid fa-circle-check"></i></div><h2>{t('تم تفعيل اشتراكك')}</h2>
        {st.sub && <p className="hint">{t('اشتراك ') + st.sub.planName + ' — ' + t('اشتراك نشط حتى ') + dateLabel(new Date(st.sub.expiresAt).toISOString().slice(0, 10)) + ' (' + st.sub.daysLeft + t(' يومًا') + ')'}</p>}
        <div className="pay-actions"><Link className="btn-primary" to="/owner/subscription/manage">{t('إدارة الاشتراك')}</Link><Link className="btn-secondary" to="/owner/finance">{t('لوحة الأرباح')}</Link></div>
      </> : st.status === 'checking' ? <>
        <div className="pay-spinner" aria-hidden="true"></div><h2>{t('جاري التحقق من الدفع...')}</h2><p className="hint">{t('لا تغلق الصفحة. نتحقق من عملية الدفع مع بوابة الدفع.')}</p>
      </> : <>
        <div className="big pay-ico bad"><i className="fa-solid fa-circle-xmark"></i></div>
        <h2>{t(st.status === 'timeout' ? 'لم يصلنا تأكيد الدفع بعد' : st.status === 'error' ? 'لم نعثر على هذه العملية' : 'لم يكتمل دفع الاشتراك')}</h2>
        <p className="hint">{t(st.status === 'timeout' ? 'إذا أتممت الدفع فسيُفعَّل اشتراكك تلقائيًا خلال دقائق. لن يُفعَّل الاشتراك إلا بعد التحقق من الدفع.' : 'لم يتم تفعيل الاشتراك ولم يُخصم أي مبلغ. يمكنك المحاولة مرة أخرى.')}</p>
        <div className="pay-actions">
          {st.status === 'timeout' && <button className="btn-primary" type="button" onClick={() => { setSt({ status: 'checking', sub: null, slow: false }); setAgain(n => n + 1); }}>{t('تحقق مرة أخرى')}</button>}
          <Link className="btn-secondary" to="/owner/subscription">{t('رجوع للخطط')}</Link>
        </div>
      </>}
    </div></div>
  );
}
