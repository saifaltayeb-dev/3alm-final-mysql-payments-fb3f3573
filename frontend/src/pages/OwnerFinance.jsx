/* لوحة الأرباح والعمولات لصاحب الملعب. كل الأرقام من /api/owner/finance (الخادم يقيّدها بحسابه فقط). */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { Kpi, PAY_STATUS, REFUND_STATUS, SETTLE_STATUS, Status } from '../components/FinanceParts';
import { money } from '../utils/format';

export default function OwnerFinance() {
  const { t, hourLabel, dateTime, dateLabel } = useI18n();
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api('GET', '/api/owner/finance')); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); const i = setInterval(() => { if (!document.hidden) load(); }, 30000); return () => clearInterval(i); }, [load]);
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const sub = d.plan.subscription, cur = d.plan.current;
  return (
    <div className="page-wrap">
      <p className="section-label">Owner finance</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '6px' }}>{t('الأرباح والعمولات')}</h1>
      <p className="hint" style={{ marginBottom: '16px' }}>{t('كل المبالغ محسوبة على الخادم بالقروش من الحجوزات المؤكدة، وتُثبَّت خطة كل حجز وعمولته لحظة إنشائه.')}</p>
      <div className="admin-grid">
        <Kpi value={money(d.totals.gross)} label="إجمالي قيمة الحجوزات" />
        <Kpi value={money(d.totals.commission)} label="عمولة المنصة" />
        <Kpi value={money(d.totals.ownerNet)} label="صافي مستحقاتك" />
        <Kpi value={money(d.totals.unpaidBalance)} label="رصيد غير مسوَّى" />
        <Kpi value={money(d.totals.refundsPaid)} label="مبالغ مستردة" />
      </div>
      <div className="panel fin-current">
        <div><b>{t('خطتك: ') + (cur.nameAr || cur.name)}</b>
          <p className="hint">{sub ? t('اشتراك نشط حتى ') + dateLabel(new Date(sub.expiresAt).toISOString().slice(0, 10)) + ' · ' + t('متبقٍ ') + sub.daysLeft + t(' يومًا')
            : t('بدون اشتراك — عمولة 10% على كل حجز. الاشتراك 500 جنيه لكل 90 يومًا بعمولة 0%.')}</p></div>
        <div className="fin-actions"><Link className="btn-primary btn-small" to="/owner/subscription">{t(sub ? 'تجديد / تغيير الخطة' : 'اشترك في بريميوم')}</Link>
          <Link className="btn-secondary btn-small" to="/owner/subscription/manage">{t('إدارة الاشتراك')}</Link></div>
      </div>

      <div className="panel"><h3>{t('مستحقاتك لكل حجز')}</h3>
        {d.payments.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الحجز', 'الملعب', 'الموعد', 'المبلغ', 'الوسيلة', 'الحالة', 'تاريخ الدفع'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.payments.map(p => <tr key={p.id}><td data-label={t('الحجز')}><small className="mono">{p.bookingId}</small></td><td data-label={t('الملعب')}>{t(p.stadiumName)}</td>
            <td data-label={t('الموعد')}>{dateLabel(p.date) + ' · ' + hourLabel(p.hour)}</td><td data-label={t('المبلغ')}>{money(p.amount)}</td>
            <td data-label={t('الوسيلة')}>{t(p.method === 'instapay' ? 'InstaPay' : p.method === 'vodafone' ? 'محفظة موبايل' : 'بطاقة / محفظة (Paymob)')}</td>
            <td data-label={t('الحالة')}><Status map={PAY_STATUS} value={p.status} /></td>
            <td data-label={t('تاريخ الدفع')}>{p.paidAt ? dateTime(p.paidAt) : '—'}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد مدفوعات مسجّلة بعد. تظهر هنا مدفوعات البطاقة والتحويلات اليدوية التي أكّدتها.')}</p>}
      </div>

      <div className="panel"><h3>{t('الاستردادات')}</h3>
        {d.refunds.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['رقم الطلب', 'الحجز', 'المبلغ', 'السبب', 'الحالة', 'المرجع'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.refunds.map(r => <tr key={r.id}><td data-label={t('رقم الطلب')}><small className="mono">{r.id}</small></td>
            <td data-label={t('الحجز')}>{t(r.booking.stadiumName)}<br /><small className="hint mono">{r.booking.id}</small></td>
            <td data-label={t('المبلغ')}>{money(r.amount)}</td><td data-label={t('السبب')}>{t(r.reasonLabel)}</td>
            <td data-label={t('الحالة')}><Status map={REFUND_STATUS} value={r.status} /></td>
            <td data-label={t('المرجع')}>{r.gatewayRef ? <small className="mono" dir="ltr">{r.gatewayRef}</small> : '—'}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد استردادات.')}</p>}
      </div>

      <div className="panel"><h3>{t('التسويات')}</h3>
        {d.settlements.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['التسوية', 'الفترة', 'الإجمالي', 'العمولة', 'الاستردادات', 'الصافي', 'الحالة', 'المرجع'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.settlements.map(s => <tr key={s.id}><td data-label={t('التسوية')}><small className="mono">{s.id}</small></td>
            <td data-label={t('الفترة')}>{s.periodStart + ' → ' + s.periodEnd}</td><td data-label={t('الإجمالي')}>{money(s.gross)}</td>
            <td data-label={t('العمولة')}>{money(s.commission)}</td><td data-label={t('الاستردادات')}>{money(s.refunds)}</td>
            <td data-label={t('الصافي')}><b>{money(s.net)}</b></td><td data-label={t('الحالة')}><Status map={SETTLE_STATUS} value={s.status} /></td>
            <td data-label={t('المرجع')}>{s.reference ? <small className="mono" dir="ltr">{s.reference}</small> : '—'}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لم تُنشأ تسوية بعد. تُنشئها إدارة المنصة من السجل المالي.')}</p>}
        <p className="hint">{t('المنصة لا تحوّل الأرباح تلقائيًا: التسوية تُسجَّل بمرجع التحويل الذي أرسلته الإدارة.')}</p>
      </div>

      <div className="panel"><h3>{t('مدفوعات الاشتراك')}</h3>
        {d.subscriptionPayments.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['رقم الدفعة', 'المبلغ', 'التاريخ', 'الحالة'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.subscriptionPayments.map(p => <tr key={p.id}><td data-label={t('رقم الدفعة')}><small className="mono">{p.id}</small></td><td data-label={t('المبلغ')}>{money(p.amount)}</td>
            <td data-label={t('التاريخ')}>{dateTime(p.createdAt)}</td><td data-label={t('الحالة')}><Status map={PAY_STATUS} value={p.status} /></td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد مدفوعات اشتراك.')}</p>}
      </div>
    </div>
  );
}
