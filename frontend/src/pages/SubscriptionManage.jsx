/* إدارة الاشتراك: الحالة والتواريخ والأيام المتبقية، سجل الاشتراكات، ومدفوعات الاشتراك، والتجديد أو الرجوع للمجاني. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { Status, SUB_STATUS, PAY_STATUS } from '../components/FinanceParts';
import { money } from '../utils/format';

export default function SubscriptionManage() {
  const { t, dateLabel, dateTime } = useI18n(), { toast } = useUI();
  const [d, setD] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setD(await api('GET', '/api/subscriptions/mine')); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const premium = d.plans.find(p => p.id === 'premium'), sub = d.subscription;
  const toFree = async () => {
    if (!window.confirm(t('التحويل للخطة المجانية فورًا؟ الحجوزات القادمة ستُحسب بعمولة 10%.'))) return;
    setBusy(true);
    try { await api('POST', '/api/subscriptions/free', {}); toast('تم التحويل للخطة المجانية'); await load(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <div className="page-wrap">
      <p className="section-label">Subscription</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '16px' }}>{t('إدارة الاشتراك')}</h1>
      <div className="panel fin-current">
        <div>
          <b>{t('الخطة الحالية: ') + (d.current.nameAr || d.current.name)}</b>
          <p className="hint">{sub ? t('بدأ في ') + dateLabel(new Date(sub.startsAt).toISOString().slice(0, 10)) + ' · ' + t('ينتهي في ') + dateLabel(new Date(sub.expiresAt).toISOString().slice(0, 10)) + ' · ' + t('متبقٍ ') + sub.daysLeft + t(' يومًا')
            : t('لا يوجد اشتراك نشط. تُحسب الحجوزات بعمولة 10%.')}</p>
        </div>
        <div className="fin-actions">
          {sub ? <Status map={SUB_STATUS} value={sub.status} /> : null}
          {premium && <Link className="btn-primary btn-small" to={'/owner/subscription/checkout/premium'}>{t(sub ? 'تجديد الاشتراك' : 'اشترك في بريميوم')}</Link>}
          {sub && <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={toFree}>{t('الرجوع للمجاني')}</button>}
          <Link className="btn-secondary btn-small" to="/owner/subscription">{t('كل الخطط')}</Link>
        </div>
      </div>
      <div className="panel"><h3>{t('سجل الاشتراكات')}</h3>
        {d.history.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الخطة', 'من', 'إلى', 'السعر', 'الحالة'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.history.map(s => <tr key={s.id}><td data-label={t('الخطة')}>{s.planName}</td>
            <td data-label={t('من')}>{dateLabel(new Date(s.startsAt).toISOString().slice(0, 10))}</td>
            <td data-label={t('إلى')}>{dateLabel(new Date(s.expiresAt).toISOString().slice(0, 10))}</td>
            <td data-label={t('السعر')}>{money(s.price)}</td><td data-label={t('الحالة')}><Status map={SUB_STATUS} value={s.status} /></td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا يوجد سجل اشتراكات بعد.')}</p>}
      </div>
      <div className="panel"><h3>{t('مدفوعات الاشتراك')}</h3>
        {d.payments.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['رقم الدفعة', 'المبلغ', 'الوسيلة', 'التاريخ', 'الحالة'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.payments.map(p => <tr key={p.id}><td data-label={t('رقم الدفعة')}><small className="mono">{p.id}</small></td>
            <td data-label={t('المبلغ')}>{money(p.amount)}</td><td data-label={t('الوسيلة')}>{t('Paymob')}</td>
            <td data-label={t('التاريخ')}>{dateTime(p.createdAt)}</td>
            <td data-label={t('الحالة')}><Status map={PAY_STATUS} value={p.status} />{p.failureReason && <><br /><small className="hint warn mono">{p.failureReason}</small></>}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد مدفوعات اشتراك بعد.')}</p>}
      </div>
      <div className="panel"><h3>{t('مقارنة سريعة')}</h3>
        <div className="table-wrap"><table className="bookings-table"><thead><tr><th></th><th>{t('بريميوم')}</th><th>{t('مجاني')}</th></tr></thead><tbody>
          <tr><td data-label="">{t('الاشتراك')}</td><td data-label={t('بريميوم')}>{money(500) + t(' / 90 يومًا')}</td><td data-label={t('مجاني')}>{t('بدون')}</td></tr>
          <tr><td data-label="">{t('العمولة')}</td><td data-label={t('بريميوم')}>0%</td><td data-label={t('مجاني')}>10%</td></tr>
          <tr><td data-label="">{t('نصيبك من حجز 1000 جنيه')}</td><td data-label={t('بريميوم')}>{money(1000)}</td><td data-label={t('مجاني')}>{money(900)}</td></tr>
        </tbody></table></div>
        <Link className="btn-secondary" to="/owner/finance">{t('لوحة الأرباح والعمولات')}</Link>
      </div>
    </div>
  );
}
