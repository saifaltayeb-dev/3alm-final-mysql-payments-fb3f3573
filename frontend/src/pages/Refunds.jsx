/* صفحة حالة طلبات الاسترداد: كل طلب وحالته ومرجعه، مع رابط لطلب جديد لحجز مدفوع مؤهل. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useAuthRedirect } from '../components/PaymentParts';
import { REFUND_STATUS, Status } from '../components/FinanceParts';
import { money } from '../utils/format';

export default function Refunds() {
  const redirect = useAuthRedirect();
  const { t, dateTime, dateLabel, hourLabel } = useI18n();
  const [d, setD] = useState(null), [pay, setPay] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { setD(await api('GET', '/api/refunds/mine')); setPay(await api('GET', '/api/payments/history')); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); const i = setInterval(() => { if (!document.hidden) load(); }, 30000); return () => clearInterval(i); }, [load]);
  if (redirect) return redirect;
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d || !pay) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const open = new Set(d.refunds.filter(r => ['pending', 'approved', 'processing'].includes(r.status)).map(r => r.bookingId));
  const eligible = pay.payments.filter(p => p.status === 'paid' && p.refundable !== false && !open.has(p.bookingId) && ['cancelled', 'confirmed'].includes(p.bookingStatus));
  return (
    <div className="page-wrap">
      <p className="section-label">Refunds</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '16px' }}>{t('طلبات الاسترداد')}</h1>
      <p className="hint" style={{ marginBottom: '14px' }}>{t('الاسترداد متاح لحجز مدفوع أُلغي، أو لحجز مدفوع قبل موعده بـ 24 ساعة على الأقل. يُراجع الطلب من الإدارة، ولا يُعاد المبلغ إلا بعد تأكيد بوابة الدفع أو تسجيل تحويل يدوي بمرجعه.')}</p>
      {d.refunds.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['رقم الطلب', 'الملعب', 'الموعد', 'المبلغ', 'السبب', 'الحالة', 'المرجع'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
        {d.refunds.map(r => <tr key={r.id}>
          <td data-label={t('رقم الطلب')}><small className="mono">{r.id}</small><br /><small className="hint">{dateTime(r.createdAt)}</small></td>
          <td data-label={t('الملعب')}>{t(r.booking.stadiumName)}<br /><small className="hint mono">{r.booking.id}</small></td>
          <td data-label={t('الموعد')}>{dateLabel(r.booking.date) + ' · ' + hourLabel(r.booking.hour)}</td>
          <td data-label={t('المبلغ')}>{money(r.amount)}</td>
          <td data-label={t('السبب')}>{t(r.reasonLabel)}{r.reason && <><br /><small className="hint" data-no-i18n>{r.reason}</small></>}</td>
          <td data-label={t('الحالة')}><Status map={REFUND_STATUS} value={r.status} />
            {r.status === 'rejected' && r.decisionNote && <><br /><small className="hint" data-no-i18n>{r.decisionNote}</small></>}
            {r.status === 'failed' && r.gatewayError && <><br /><small className="hint warn mono">{r.gatewayError.slice(0, 60)}</small></>}</td>
          <td data-label={t('المرجع')}>{r.gatewayRef ? <small className="mono" dir="ltr">{r.gatewayRef}</small> : '—'}</td>
        </tr>)}
      </tbody></table></div> : <p className="hint">{t('لا توجد طلبات استرداد بعد.')}</p>}
      <div className="panel" style={{ marginTop: '18px' }}><h3>{t('حجوزات يمكنك طلب استردادها')}</h3>
        {eligible.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الملعب', 'الموعد', 'المبلغ', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {eligible.map(p => <tr key={p.id}><td data-label={t('الملعب')}>{t(p.stadiumName)}</td><td data-label={t('الموعد')}>{dateLabel(p.date) + ' · ' + hourLabel(p.hour)}</td>
            <td data-label={t('المبلغ')}>{money(p.amount)}</td><td className="actions"><Link className="btn-secondary btn-small" to={'/refunds/request/' + p.bookingId}>{t('طلب استرداد')}</Link></td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد حجوزات مدفوعة مؤهلة الآن.')}</p>}
        <Link className="btn-secondary" to="/payments">{t('سجل المدفوعات')}</Link>
      </div>
    </div>
  );
}
