/* لوحة المالية للمسؤول: العمولات، إيراد الاشتراكات، الاسترداد (مراجعة وتنفيذ)، التسويات، وحركة السجل المالي.
   التنفيذ الفعلي للاسترداد يمر بالخادم: لا يُعلَن "مسترد" إلا بعد تأكيد بوابة الدفع أو تسجيل تحويل يدوي بمرجعه. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { Kpi, PAY_STATUS, REFUND_STATUS, SETTLE_STATUS, Status, Tabs } from '../components/FinanceParts';
import { money } from '../utils/format';

const KINDS = [['', 'الكل'], ['platform_commission', 'عمولة المنصة'], ['commission_reversal', 'عكس عمولة'], ['owner_entitlement', 'مستحق المالك'],
  ['owner_entitlement_reversal', 'خصم مستحق'], ['subscription_fee', 'اشتراك'], ['refund', 'استرداد'], ['settlement_paid', 'تسوية مدفوعة'], ['gateway_fee', 'رسوم بوابة'], ['adjustment', 'تسوية يدوية']];
const REF_TABS = [['', 'الكل'], ['pending', 'بانتظار المراجعة'], ['approved', 'موافق عليها'], ['processing', 'جاري التنفيذ'], ['refunded', 'مستردة'], ['rejected', 'مرفوضة'], ['failed', 'فاشلة']];

export default function AdminFinance() {
  const { t, dateTime, dateLabel, hourLabel } = useI18n(), { toast } = useUI();
  const [d, setD] = useState(null), [err, setErr] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [kind, setKind] = useState(''), [rtab, setRtab] = useState(''), [busy, setBusy] = useState('');
  const [act, setAct] = useState({ ownerId: '', planId: 'premium', note: '' }), [stl, setStl] = useState({ ownerId: '', from: '', to: '', note: '' });
  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from); if (to) qs.set('to', to); if (kind) qs.set('kind', kind);
      setD(await api('GET', '/api/admin/finance' + (qs.toString() ? '?' + qs.toString() : '')));
    } catch (e) { setErr(e.message); }
  }, [from, to, kind]);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="page-wrap"><div className="panel pay-center"><h2>{t('تعذّر تحميل البيانات')}</h2><p className="hint">{t(err)}</p></div></div>;
  if (!d) return <div className="page-wrap"><div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div></div></div>;
  const run = async (id, fn, msg) => { if (busy) return; setBusy(id); try { await fn(); toast(msg); await load(); } catch (e) { toast(e.message); await load(); } setBusy(''); };
  const approve = r => {
    const v = window.prompt(t('مبلغ الاسترداد بالجنيه (اتركه فارغًا للمبلغ الكامل ') + money(r.amount) + ')', '');
    if (v === null) return;
    const amount = v.trim() === '' ? undefined : Number(v);
    if (amount !== undefined && (!isFinite(amount) || amount <= 0)) return toast('مبلغ غير صحيح');
    run(r.id, () => api('POST', '/api/admin/refunds/' + r.id + '/approve', { amount }), 'تمت الموافقة على الطلب');
  };
  const reject = r => {
    const note = window.prompt(t('سبب الرفض (يظهر للعميل)'), '');
    if (note === null) return;
    run(r.id, () => api('POST', '/api/admin/refunds/' + r.id + '/reject', { note }), 'تم رفض الطلب');
  };
  const process = r => {
    if (r.method === 'manual') {
      const ref = window.prompt(t('مرجع التحويل الذي أرسلته للعميل (رقم العملية أو ملاحظة)'), '');
      if (ref === null) return;
      return run(r.id, () => api('POST', '/api/admin/refunds/' + r.id + '/process', { reference: ref }), 'تم تسجيل الاسترداد');
    }
    if (!window.confirm(t('تنفيذ استرداد ') + money(r.amount) + t(' عبر Paymob؟ لا يمكن التراجع بعد تأكيد البوابة.'))) return;
    run(r.id, () => api('POST', '/api/admin/refunds/' + r.id + '/process', {}), 'تم تنفيذ الاسترداد عبر Paymob');
  };
  const refunds = d.refunds.filter(r => !rtab || r.status === rtab);
  return (
    <div className="page-wrap">
      <p className="section-label">Admin finance</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '6px' }}>{t('المالية والاشتراكات')}</h1>
      <p className="hint" style={{ marginBottom: '14px' }}>{t('كل الأرقام من السجل المالي ومراجعة العمولات، محسوبة بالقروش على الخادم.')}</p>
      <div className="fin-filters">
        <label>{t('من')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>{t('إلى')}<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <button type="button" className="btn-secondary btn-small" onClick={load}>{t('تحديث')}</button>
        {(from || to) && <button type="button" className="btn-secondary btn-small" onClick={() => { setFrom(''); setTo(''); }}>{t('إزالة الفترة')}</button>}
      </div>
      <div className="admin-grid">
        <Kpi value={money(d.totals.commissionNet)} label="صافي عمولة المنصة" />
        <Kpi value={money(d.totals.subscriptionRevenue)} label="إيراد الاشتراكات" />
        <Kpi value={money(d.totals.refundsPaid)} label="مبالغ مستردة" />
        <Kpi value={money(d.totals.ownerPayable)} label="مستحق لأصحاب الملاعب" />
        <Kpi value={money(d.totals.settlementsPaid)} label="تسويات مدفوعة" />
      </div>

      <div className="panel"><h3>{t('طلبات الاسترداد')}</h3>
        <Tabs tabs={REF_TABS} value={rtab} onChange={setRtab} />
        {refunds.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الطلب', 'الحجز', 'العميل', 'المبلغ', 'الوسيلة', 'الحالة', 'مرجع البوابة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {refunds.map(r => <tr key={r.id}>
            <td data-label={t('الطلب')}><small className="mono">{r.id}</small><br /><small className="hint">{dateTime(r.createdAt)}</small></td>
            <td data-label={t('الحجز')}>{t(r.booking.stadiumName)}<br /><small className="hint">{r.booking.id + ' · ' + dateLabel(r.booking.date) + ' ' + hourLabel(r.booking.hour)}</small></td>
            <td data-label={t('العميل')} data-no-i18n>{r.user && <>{r.user.name}<br /><small className="hint" dir="ltr">{r.user.phone}</small></>}</td>
            <td data-label={t('المبلغ')}><b>{money(r.amount)}</b></td>
            <td data-label={t('الوسيلة')}>{t(r.method === 'paymob' ? 'Paymob' : 'تحويل يدوي')}</td>
            <td data-label={t('الحالة')}><Status map={REFUND_STATUS} value={r.status} />{r.gatewayError && <><br /><small className="hint warn mono">{r.gatewayError.slice(0, 48)}</small></>}</td>
            <td data-label={t('مرجع البوابة')}>{r.gatewayRef ? <small className="mono" dir="ltr">{r.gatewayRef}</small> : '—'}</td>
            <td className="actions" data-label="">
              {r.status === 'pending' && <><button type="button" className="btn-primary btn-small" disabled={busy === r.id} onClick={() => approve(r)}>{t('موافقة')}</button>
                <button type="button" className="btn-danger btn-small" disabled={busy === r.id} onClick={() => reject(r)}>{t('رفض')}</button></>}
              {(r.status === 'approved' || r.status === 'failed') && <button type="button" className="btn-primary btn-small" disabled={busy === r.id} onClick={() => process(r)}>{t('تنفيذ الاسترداد')}</button>}
            </td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد طلبات في هذا القسم.')}</p>}
        <p className="hint">{t('الطلب "موافق عليه" ليس استردادًا: المال لم يخرج بعد. لا يصبح "مسترد" إلا بعد تأكيد Paymob أو تسجيل تحويل يدوي بمرجعه.')}</p>
      </div>

      <div className="panel"><h3>{t('اشتراكات أصحاب الملاعب')}</h3>
        <div className="table-wrap"><table className="bookings-table"><thead><tr>{['صاحب الملعب', 'الملاعب', 'الخطة', 'تنتهي في', 'المتبقي', 'إجمالي الحجوزات', 'عمولة المنصة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.subscriptions.map(o => <tr key={o.ownerId}><td data-label={t('صاحب الملعب')} data-no-i18n>{o.name}<br /><small className="hint" dir="ltr">{o.email}</small></td>
            <td data-label={t('الملاعب')}>{o.stadiums}</td><td data-label={t('الخطة')}>{o.planId === 'premium' ? <span className="status done">{t('بريميوم')}</span> : <span className="status pending">{t('مجاني')}</span>}</td>
            <td data-label={t('تنتهي في')}>{o.expiresAt ? dateLabel(new Date(o.expiresAt).toISOString().slice(0, 10)) : '—'}</td>
            <td data-label={t('المتبقي')}>{o.expiresAt ? o.daysLeft + t(' يومًا') : '—'}</td>
            <td data-label={t('إجمالي الحجوزات')}>{money(o.gross)}</td><td data-label={t('عمولة المنصة')}>{money(o.commission)}</td>
            <td className="actions" data-label=""><button type="button" className="btn-secondary btn-small" onClick={() => setAct(a => ({ ...a, ownerId: String(o.ownerId) }))}>{t('تفعيل يدوي')}</button></td></tr>)}
        </tbody></table></div>
        <div className="fin-form">
          <h4>{t('تفعيل اشتراك مدفوع خارج المنصة')}</h4>
          <label>{t('صاحب الملعب')}<select value={act.ownerId} onChange={e => setAct(a => ({ ...a, ownerId: e.target.value }))}>
            <option value="">{t('— اختر —')}</option>{d.subscriptions.map(o => <option key={o.ownerId} value={o.ownerId}>{o.name}</option>)}</select></label>
          <label>{t('الخطة')}<select value={act.planId} onChange={e => setAct(a => ({ ...a, planId: e.target.value }))}><option value="premium">Premium</option><option value="free">Free</option></select></label>
          <label>{t('المرجع / السبب')}<input value={act.note} maxLength={200} onChange={e => setAct(a => ({ ...a, note: e.target.value }))} placeholder={t('مثال: تحويل بنكي 500 جنيه — إيصال 1234')} /></label>
          <button type="button" className="btn-primary btn-small" disabled={!act.ownerId || busy === 'activate'} onClick={() => run('activate', () => api('POST', '/api/admin/subscriptions', { ownerId: +act.ownerId, planId: act.planId, note: act.note }), 'تم تفعيل الاشتراك')}>{t('تفعيل')}</button>
          <p className="hint">{t('يُسجَّل التفعيل اليدوي بمرجعه في السجل المالي كإيراد اشتراك.')}</p>
        </div>
      </div>

      <div className="panel"><h3>{t('حركة السجل المالي')}</h3>
        <div className="fin-filters"><label>{t('النوع')}<select value={kind} onChange={e => setKind(e.target.value)}>{KINDS.map(k => <option key={k[0]} value={k[0]}>{t(k[1])}</option>)}</select></label></div>
        <div className="table-wrap"><table className="bookings-table"><thead><tr>{['التاريخ', 'النوع', 'المبلغ', 'صاحب الملعب', 'الحجز/الاشتراك', 'ملاحظة'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.transactions.map(x => <tr key={x.id}><td data-label={t('التاريخ')}>{dateTime(x.createdAt)}</td>
            <td data-label={t('النوع')}>{t((KINDS.find(k => k[0] === x.kind) || ['', x.kind])[1])}</td>
            <td data-label={t('المبلغ')} className={x.amount < 0 ? 'neg' : ''}>{money(x.amount)}</td>
            <td data-label={t('صاحب الملعب')} data-no-i18n>{x.ownerName || '—'}</td>
            <td data-label={t('الحجز/الاشتراك')}><small className="mono">{x.bookingId || x.subscriptionId || x.refundId || '—'}</small></td>
            <td data-label={t('ملاحظة')} data-no-i18n><small className="hint">{x.memo}</small></td></tr>)}
        </tbody></table></div>
      </div>

      <div className="panel"><h3>{t('التسويات')}</h3>
        <div className="fin-form">
          <label>{t('صاحب الملعب')}<select value={stl.ownerId} onChange={e => setStl(s => ({ ...s, ownerId: e.target.value }))}>
            <option value="">{t('— اختر —')}</option>{d.subscriptions.map(o => <option key={o.ownerId} value={o.ownerId}>{o.name}</option>)}</select></label>
          <label>{t('من')}<input type="date" value={stl.from} onChange={e => setStl(s => ({ ...s, from: e.target.value }))} /></label>
          <label>{t('إلى')}<input type="date" value={stl.to} onChange={e => setStl(s => ({ ...s, to: e.target.value }))} /></label>
          <label>{t('ملاحظة')}<input value={stl.note} maxLength={200} onChange={e => setStl(s => ({ ...s, note: e.target.value }))} /></label>
          <button type="button" className="btn-primary btn-small" disabled={!stl.ownerId || !stl.from || !stl.to || busy === 'stl'} onClick={() => run('stl', () => api('POST', '/api/admin/settlements', { ownerId: +stl.ownerId, from: stl.from, to: stl.to, note: stl.note }), 'تم إنشاء التسوية')}>{t('إنشاء تسوية')}</button>
        </div>
        {d.settlements.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['التسوية', 'صاحب الملعب', 'الفترة', 'الإجمالي', 'العمولة', 'الاستردادات', 'الصافي', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.settlements.map(s => <tr key={s.id}><td data-label={t('التسوية')}><small className="mono">{s.id}</small></td><td data-label={t('صاحب الملعب')} data-no-i18n>{s.ownerName}</td>
            <td data-label={t('الفترة')}>{s.periodStart + ' → ' + s.periodEnd}</td><td data-label={t('الإجمالي')}>{money(s.gross)}</td><td data-label={t('العمولة')}>{money(s.commission)}</td>
            <td data-label={t('الاستردادات')}>{money(s.refunds)}</td><td data-label={t('الصافي')}><b>{money(s.net)}</b></td><td data-label={t('الحالة')}><Status map={SETTLE_STATUS} value={s.status} /></td>
            <td className="actions" data-label="">{s.status !== 'paid' && <button type="button" className="btn-primary btn-small" disabled={busy === s.id} onClick={() => { const ref = window.prompt(t('مرجع التحويل إلى صاحب الملعب'), ''); if (ref === null) return; run(s.id, () => api('POST', '/api/admin/settlements/' + s.id + '/pay', { reference: ref }), 'تم تسجيل التسوية كمدفوعة'); }}>{t('تسجيل الدفع')}</button>}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد تسويات بعد.')}</p>}
      </div>

      <div className="panel"><h3>{t('مدفوعات فاشلة')}</h3>
        {d.failedPayments.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الدفعة', 'الحجز', 'العميل', 'المبلغ', 'السبب', 'التاريخ'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.failedPayments.map(p => <tr key={p.id}><td data-label={t('الدفعة')}><small className="mono">{p.id}</small></td><td data-label={t('الحجز')}><small className="mono">{p.bookingId}</small></td>
            <td data-label={t('العميل')} dir="ltr">{p.userEmail}</td><td data-label={t('المبلغ')}>{money(p.amount)}</td>
            <td data-label={t('السبب')}><small className="hint mono">{p.failureReason || '—'}</small></td><td data-label={t('التاريخ')}>{dateTime(p.createdAt)}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد مدفوعات فاشلة.')}</p>}
      </div>

      <div className="panel"><h3>{t('مدفوعات الاشتراك')}</h3>
        {d.subscriptionPayments.length ? <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الدفعة', 'صاحب الملعب', 'المبلغ', 'الحالة', 'التاريخ'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
          {d.subscriptionPayments.map(p => <tr key={p.id}><td data-label={t('الدفعة')}><small className="mono">{p.id}</small></td><td data-label={t('صاحب الملعب')} data-no-i18n>{p.ownerName}</td>
            <td data-label={t('المبلغ')}>{money(p.amount)}</td><td data-label={t('الحالة')}><Status map={PAY_STATUS} value={p.status} /></td><td data-label={t('التاريخ')}>{dateTime(p.createdAt)}</td></tr>)}
        </tbody></table></div> : <p className="hint">{t('لا توجد مدفوعات اشتراك.')}</p>}
      </div>
      <Link className="btn-secondary" to="/admin">{t('لوحة التحكم')}</Link>
    </div>
  );
}
