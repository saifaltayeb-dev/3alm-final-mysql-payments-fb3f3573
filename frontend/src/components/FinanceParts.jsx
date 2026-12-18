/* مكوّنات مشتركة لصفحات المالية والاشتراكات: شارات الحالة، بطاقات الأرقام، التبويبات، وبطاقة الخطة.
   كل النصوص بالعربية في المصدر وتُترجم وقت العرض (i18n/finance-dictionary.js). */
import { useI18n } from '../context/I18nContext';
import { money } from '../utils/format';

export const SUB_STATUS = { active: ['confirmed', 'نشط'], expired: ['cancelled', 'منتهي'], cancelled: ['cancelled', 'ملغي'], superseded: ['cancelled', 'مستبدل'] };
export const REFUND_STATUS = { pending: ['pending', 'بانتظار المراجعة'], approved: ['confirmed', 'تمت الموافقة'], processing: ['pending', 'جاري التنفيذ'],
  refunded: ['done', 'تم الاسترداد'], rejected: ['cancelled', 'مرفوض'], failed: ['cancelled', 'فشل الاسترداد'] };
export const PAY_STATUS = { paid: ['done', 'مدفوع'], pending: ['pending', 'بانتظار الدفع'], failed: ['cancelled', 'فشل الدفع'], cancelled: ['cancelled', 'ملغي'],
  expired: ['cancelled', 'انتهت المهلة'], refunded: ['done', 'مسترد'] };
export const SETTLE_STATUS = { draft: ['pending', 'مسودة'], pending: ['pending', 'بانتظار الدفع'], paid: ['done', 'مدفوعة'], cancelled: ['cancelled', 'ملغاة'] };

export function Status({ map, value }) {
  const { t } = useI18n(), m = (map || {})[value] || ['pending', value || '—'];
  return <span className={'status ' + m[0]}>{t(m[1])}</span>;
}

export function Kpi({ value, label, tone }) {
  const { t } = useI18n();
  return <div className={'kpi' + (tone ? ' kpi-' + tone : '')}><div className="kv">{value}</div><div className="kl">{t(label)}</div></div>;
}

export function Tabs({ tabs, value, onChange }) {
  const { t } = useI18n();
  return <div className="tabs">{tabs.map(x => <button key={x[0]} type="button" className={'filter-tab' + (value === x[0] ? ' active-tab' : '')} onClick={() => onChange(x[0])}>{t(x[1])}</button>)}</div>;
}

/* بطاقة خطة: السعر والمدة والعمولة وما يعنيه ذلك لحجز بـ 1000 جنيه. */
export function PlanCard({ plan, current, onChoose, busy, cta }) {
  const { t, lang } = useI18n();
  const example = 1000, commission = Math.round(example * plan.commissionBp / 10000);
  return (
    <div className={'plan-card' + (plan.id === current ? ' on' : '')}>
      {plan.id === current && <span className="plan-badge">{t('خطتك الحالية')}</span>}
      <h3>{lang === 'en' ? plan.name : plan.nameAr}</h3>
      <div className="plan-price">{plan.price ? <>{money(plan.price)}<small>{t('كل ' + plan.durationDays + ' يومًا')}</small></> : <>{t('بدون اشتراك')}<small>{t('تدفع فقط عمولة على كل حجز')}</small></>}</div>
      <ul className="plan-list">
        <li><i className="fa-solid fa-percent"></i>{t('عمولة المنصة: ') + plan.commissionPct + '%'}</li>
        <li><i className="fa-solid fa-hand-holding-dollar"></i>{t('نصيبك من حجز 1000 جنيه: ') + money(example - commission)}</li>
        <li><i className="fa-solid fa-circle-check"></i>{t('العمولة تُحسب على الخادم وتُثبَّت لحظة الحجز')}</li>
      </ul>
      <p className="hint" data-no-i18n>{lang === 'en' ? plan.descriptionEn : plan.description}</p>
      {onChoose && <button type="button" className={plan.id === current ? 'btn-secondary btn-block' : 'btn-primary btn-block'} disabled={busy || (plan.id === current && !plan.price)} onClick={() => onChoose(plan)}>
        {busy ? t('جارٍ التنفيذ...') : t(cta || (plan.id === current ? 'خطتك الحالية' : plan.price ? 'اشترك الآن' : 'التحويل للخطة المجانية'))}</button>}
    </div>
  );
}
