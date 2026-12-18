/* صفحة دفع الاشتراك: المبلغ من الخادم (سعر الخطة في قاعدة البيانات)، والدفع على صفحة Paymob المستضافة.
   لا تمر بيانات البطاقة بالموقع، ولا يُفعَّل الاشتراك إلا بعد تحقق الخادم من الدفع. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { money } from '../utils/format';

export default function SubscriptionCheckout() {
  const { planId } = useParams();
  const { t, dateLabel } = useI18n(), nav = useNavigate();
  const [d, setD] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api('GET', '/api/subscriptions/mine')); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const plan = d.plans.find(p => p.id === planId);
  if (!plan) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('الخطة غير موجودة')}</h2><Link className="btn-secondary" to="/owner/subscription">{t('كل الخطط')}</Link></div></div>;
  const payNow = async () => {
    if (busy) return; setBusy(true); setErr('');
    try {
      const r = await api('POST', '/api/subscriptions/checkout', { planId });
      if (r.switched || !r.checkoutUrl) { nav('/owner/subscription/manage'); return; }
      window.location.assign(r.checkoutUrl);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const renewing = d.subscription && d.subscription.planId === plan.id;
  return (
    <div className="page-wrap mid">
      <p className="section-label">Subscription checkout</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '16px' }}>{t('دفع الاشتراك')}</h1>
      <div className="book-layout pay-layout">
        <div className="panel pay-summary">
          <div className="pay-stadium"><div><h3>{t('اشتراك ') + (plan.nameAr || plan.name)}</h3><p className="hint" data-no-i18n>{plan.description}</p></div></div>
          <dl className="pay-dl">
            <dt>{t('المدة')}</dt><dd>{plan.durationDays + t(' يومًا')}</dd>
            <dt>{t('عمولة المنصة')}</dt><dd>{plan.commissionPct + '%'}</dd>
            <dt>{t('يبدأ من')}</dt><dd>{renewing ? dateLabel(new Date(d.subscription.expiresAt).toISOString().slice(0, 10)) : t('لحظة تأكيد الدفع')}</dd>
            <dt>{t('الدفع')}</dt><dd>{t('بطاقة / محفظة عبر Paymob')}</dd>
          </dl>
          <div className="pay-total"><span>{t('الإجمالي')}</span><b>{money(plan.price)}</b></div>
        </div>
        <aside className="panel summary pay-aside">
          <h3>{t('تأكيد الدفع')}</h3>
          <p className="hint">{t('سيتم تحويلك لصفحة Paymob الآمنة. لا نطّلع على بيانات بطاقتك ولا نحفظها.')}</p>
          {err && <div className="field-error pay-error" role="alert">{t(err)}</div>}
          <button className="btn-primary btn-block pay-btn" type="button" disabled={busy} aria-busy={busy} onClick={payNow}>
            {busy ? <><span className="pay-spinner sm" aria-hidden="true"></span>{t('جاري تحويلك لصفحة الدفع...')}</> : <><i className="fa-solid fa-lock"></i>{' '}{t('ادفع ') + money(plan.price)}</>}</button>
          <p className="hint pay-secure"><i className="fa-solid fa-shield-halved"></i> {t('يُفعَّل الاشتراك بعد تأكيد بوابة الدفع فقط. إن أُلغي الدفع أو فشل، لا يُخصم شيء ولا يتغيّر اشتراكك.')}</p>
          <Link className="btn-secondary btn-block" to="/owner/subscription">{t('رجوع للخطط')}</Link>
        </aside>
      </div>
    </div>
  );
}
