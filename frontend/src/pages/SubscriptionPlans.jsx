/* صفحة خطط الاشتراك: مقارنة بريميوم والمجاني، والخطة الحالية، والتحويل بينهما.
   الشراء يمر بالخادم (نية دفع Paymob)، والتفعيل لا يحدث إلا بعد تحقق الدفع. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { PlanCard, Status, SUB_STATUS } from '../components/FinanceParts';

export default function SubscriptionPlans() {
  const { t, dateLabel } = useI18n(), nav = useNavigate(), { toast } = useUI();
  const [d, setD] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api('GET', '/api/subscriptions/plans')); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const choose = async plan => {
    if (plan.price) return nav('/owner/subscription/checkout/' + plan.id);
    setBusy(plan.id);
    try { await api('POST', '/api/subscriptions/free', {}); toast('تم التحويل للخطة المجانية'); await load(); }
    catch (e) { toast(e.message); }
    setBusy('');
  };
  return (
    <div className="page-wrap">
      <p className="section-label">Subscription</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '8px' }}>{t('خطط اشتراك أصحاب الملاعب')}</h1>
      <p className="hint" style={{ marginBottom: '18px' }}>{t('خطة واحدة واضحة: إما اشتراك ثابت بعمولة 0%، أو بدون اشتراك بعمولة 10% على كل حجز. تُحسب العمولة على الخادم وتُثبَّت لحظة الحجز، فتغيير الخطة لا يغيّر حسابات الحجوزات السابقة.')}</p>
      {d.subscription && <div className="panel fin-current"><div><b>{t('خطتك الحالية: ')}{d.current.nameAr || d.current.name}</b>
        <p className="hint">{t('تنتهي في ') + dateLabel(new Date(d.subscription.expiresAt).toISOString().slice(0, 10)) + ' · ' + t('متبقٍ ') + d.subscription.daysLeft + t(' يومًا')}</p></div>
        <div className="fin-actions"><Status map={SUB_STATUS} value={d.subscription.status} /><Link className="btn-secondary btn-small" to="/owner/subscription/manage">{t('إدارة الاشتراك')}</Link></div></div>}
      <div className="plan-grid">{d.plans.map(p => <PlanCard key={p.id} plan={p} current={d.current.id} onChoose={choose} busy={busy === p.id} />)}</div>
      <div className="panel" style={{ marginTop: '18px' }}><h3>{t('ماذا يحدث عند التغيير؟')}</h3>
        <ul className="hint" style={{ lineHeight: 1.9, paddingInlineStart: '20px' }}>
          <li>{t('الترقية تُفعَّل بعد تأكيد الدفع فقط، وتضيف 90 يومًا من تاريخ التفعيل (أو من نهاية اشتراكك الحالي إن كان نشطًا).')}</li>
          <li>{t('الرجوع للمجاني فوري: الحجوزات القادمة تُحسب بعمولة 10%، والحجوزات السابقة تحتفظ بنسبتها القديمة.')}</li>
          <li>{t('لا تُخصم أي مبالغ تلقائيًا من بطاقتك: كل تجديد دفعة تُوافق عليها بنفسك.')}</li>
        </ul>
        <Link className="btn-secondary" to="/owner/finance">{t('لوحة الأرباح والعمولات')}</Link>
      </div>
    </div>
  );
}
