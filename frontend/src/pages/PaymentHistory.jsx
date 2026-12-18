/* سجل مدفوعات اللاعب: كل عمليات الدفع (بطاقة/محفظة أو تحويل يدوي) وطلبات الاسترداد.
   كل الأرقام من الخادم (/api/payments/history)؛ الصفحة لا تحسب أي مبلغ مالي بنفسها. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useAuthRedirect } from '../components/PaymentParts';
import { Kpi, PAY_STATUS, REFUND_STATUS, Status, Tabs } from '../components/FinanceParts';
import { money } from '../utils/format';

const TABS = [['all', 'الكل'], ['paid', 'المدفوعة'], ['pending', 'بانتظار الدفع'], ['failed', 'الفاشلة'], ['refunds', 'طلبات الاسترداد']];
const METHOD = { paymob: 'بطاقة / محفظة (Paymob)', instapay: 'InstaPay', vodafone: 'محفظة موبايل', demo: 'دفع تجريبي (بدون خصم)' };

export default function PaymentHistory() {
  const redirect = useAuthRedirect();
  const { t, dateTime, hourLabel, dateLabel } = useI18n();
  const [d, setD] = useState(null), [tab, setTab] = useState('all'), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api('GET', '/api/payments/history')); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  if (redirect) return redirect;
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div><p className="hint">{t('جاري التحميل...')}</p></div></div>;
  const openRefund = new Set(d.refunds.filter(r => ['pending', 'approved', 'processing'].includes(r.status)).map(r => r.bookingId));
  const rows = d.payments.filter(p => tab === 'all' || (tab === 'refunds' ? false : p.status === tab));
  return (
    <div className="page-wrap">
      <p className="section-label">Payments</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '16px' }}>{t('سجل المدفوعات')}</h1>
      <div className="admin-grid">
        <Kpi value={money(d.summary.paid)} label="إجمالي ما دفعته" />
        <Kpi value={money(d.summary.refunded)} label="إجمالي ما استُرد لك" />
        <Kpi value={d.payments.length} label="عدد العمليات" />
        <Kpi value={d.refunds.length} label="طلبات الاسترداد" />
      </div>
      <div className="fin-actions"><Link className="btn-secondary" to="/refunds">{t('طلبات الاسترداد')}</Link><Link className="btn-secondary" to="/my-booking">{t('حجوزاتي')}</Link></div>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'refunds' ? (
        d.refunds.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['رقم الطلب', 'الحجز', 'المبلغ', 'الحالة', 'تاريخ الطلب'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.refunds.map(r => <tr key={r.id}><td data-label={t('رقم الطلب')}><small className="mono">{r.id}</small></td>
            <td data-label={t('الحجز')}>{t(r.booking.stadiumName)}<br /><small className="hint">{r.booking.id}</small></td>
            <td data-label={t('المبلغ')}>{money(r.amount)}</td><td data-label={t('الحالة')}><Status map={REFUND_STATUS} value={r.status} /></td>
            <td data-label={t('تاريخ الطلب')}>{dateTime(r.createdAt)}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد طلبات استرداد.')}</p>
      ) : rows.length ? (
        <div className="table-wrap"><table className="bookings-table"><thead><tr>{['التاريخ', 'الملعب', 'الحجز', 'المبلغ', 'الوسيلة', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {rows.map(p => <tr key={p.id}>
            <td data-label={t('التاريخ')}>{dateTime(p.createdAt)}</td>
            <td data-label={t('الملعب')}>{t(p.stadiumName)}<br /><small className="hint">{dateLabel(p.date) + ' · ' + hourLabel(p.hour)}</small></td>
            <td data-label={t('الحجز')}><small className="mono">{p.bookingId}</small></td>
            <td data-label={t('المبلغ')}>{money(p.amount)}</td>
            <td data-label={t('الوسيلة')}>{t(METHOD[p.method] || METHOD[p.mode] || '—')}</td>
            <td data-label={t('الحالة')}><Status map={PAY_STATUS} value={p.status} />{p.needsReview && <><br /><small className="hint warn">{t('قيد المراجعة')}</small></>}</td>
            <td className="actions" data-label="">
              {p.status === 'pending' && <Link className="btn-primary btn-small" to={'/checkout/' + p.bookingId}>{t('أكمل الدفع')}</Link>}
              {p.status === 'paid' && p.refundable !== false && !openRefund.has(p.bookingId) && <Link className="btn-secondary btn-small" to={'/refunds/request/' + p.bookingId}>{t('طلب استرداد')}</Link>}
            </td></tr>)}
        </tbody></table></div>
      ) : <p className="hint">{t('لا توجد عمليات في هذا القسم.')}</p>}
    </div>
  );
}
