import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { money } from '../utils/format';

/* طابور "بانتظار الدفع" للمالك والمسؤول: الأقدم أولًا، مع رقم العملية وصورة الإيصال. التأكيد والرفض يتمان في الخادم فقط. */
const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
export default function PayQueue({ base, onChange }) {
  const { t, hourLabel } = useI18n(), store = useStore(), { toast } = useUI();
  const [q, setQ] = useState(null), [refunds, setRefunds] = useState([]), [busy, setBusy] = useState(''), [rej, setRej] = useState(null), [reason, setReason] = useState('');
  const load = useCallback(async () => { try { const r = await api('GET', base + '/payments'); setQ(r.queue); setRefunds(r.refunds || []); } catch (e) { /* يُعاد التحميل في الدورة التالية */ } }, [base]);
  useEffect(() => { load(); const id = setInterval(() => { if (!document.hidden) load(); }, 15000); return () => clearInterval(id); }, [load]);
  const run = async (id, path, body, msg, root = '/payments/') => {
    if (busy) return; setBusy(id);
    try { await api('POST', base + root + encodeURIComponent(id) + path, body); toast(msg); setRej(null); setReason(''); await load(); store.refresh(); onChange && onChange(); } catch (e) { toast(e.message); await load(); }
    setBusy('');
  };
  if (!q) return null;
  return (
    <div className="panel" id="payQueue"><h2><i className="fa-solid fa-hourglass-half"></i> {t('حجوزات بانتظار الدفع')} {q.length > 0 && <span className="status pending" style={{ marginInlineStart: '8px' }}>{q.length}</span>}</h2>
      <p className="hint" style={{ marginBottom: '12px' }}>{t('الأقدم أولًا. تأكد من وصول المبلغ على رقمك ثم اضغط «تم استلام الدفع». الرفض يحرّر الموعد فورًا.')}</p>
      {refunds.length > 0 && <div className="payq-refunds" id="refundsOwed"><h3 style={{ margin: '4px 0 8px', fontSize: '.95rem' }}><i className="fa-solid fa-rotate-left"></i> {t('مبالغ مستحقة للعملاء (استرداد)')}</h3>
        <p className="hint" style={{ marginBottom: '8px' }}>{t('الاسترداد يتم خارج المنصة (تحويل للاعب). هنا تسجّل فقط أنك ردّيت المبلغ.')}</p>
        {refunds.map(x => <div key={x.bookingId} className="payq-actions" style={{ justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-light)' }}>
          <span><b data-no-i18n>{x.stadiumName}</b> · {x.date + ' ' + hourLabel(x.hour)} · <span data-no-i18n>{x.name} <span dir="ltr">{x.phone}</span></span> · <b>{money(x.amount)}</b> <small className="hint mono">{x.bookingId}</small></span>
          <button type="button" className="btn-secondary btn-small" disabled={busy === x.bookingId} data-refunded={x.bookingId} onClick={() => run(x.bookingId, '/refunded', {}, 'تم تسجيل الاسترداد', '/bookings/')}>{t('تم الاسترداد')}</button></div>)}
      </div>}
      {q.length === 0 ? <p className="hint">{t('لا توجد حجوزات بانتظار الدفع.')}</p> : <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الموعد', 'العميل', 'المبلغ والوسيلة', 'رقم العملية', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
        {q.map(x => <tr key={x.bookingId}>
          <td data-label={t('الموعد')}><b data-no-i18n>{x.stadiumName}</b><br />{x.date + ' ' + hourLabel(x.hour) + ' – ' + hourLabel(x.hour + x.duration)}<br /><small className="mono">{x.bookingId}</small></td>
          <td data-label={t('العميل')} data-no-i18n>{x.name}<br /><small dir="ltr" className="hint">{x.phone}</small></td>
          <td data-label={t('المبلغ والوسيلة')}><b>{money(x.amount)}</b><br /><small className="hint">{x.methodLabel ? t(x.methodLabel) : t('لم يختر وسيلة بعد')}</small></td>
          <td data-label={t('رقم العملية')}>{x.reference ? <div className="payq-meta"><span className="payq-ref" dir="ltr" data-no-i18n>{x.reference}</span>{x.hasReceipt && <a href={'/api/payments/booking/' + encodeURIComponent(x.bookingId) + '/receipt'} target="_blank" rel="noreferrer">{t('صورة الإيصال')}</a>}</div> : <small className="hint">{t('لم يُرسل بعد')}</small>}</td>
          <td data-label={t('الحالة')}><span className={'status ' + (x.state === 'submitted' ? 'pending' : x.state === 'expired' ? 'cancelled' : 'pending')}>{t(x.state === 'submitted' ? 'بانتظار التأكيد' : x.state === 'expired' ? 'انتهت المهلة' : 'لم يُرسل التحويل')}</span>{x.holdSecondsLeft > 0 && <><br /><small className="hint mono">{mmss(x.holdSecondsLeft)}</small></>}</td>
          <td className="actions" data-label="">{rej === x.bookingId
            ? <div className="payq-actions"><input className="pay-input" style={{ minWidth: '160px' }} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('سبب الرفض')} autoFocus />
              <button type="button" className="btn-danger" disabled={busy === x.bookingId} onClick={() => run(x.bookingId, '/reject', { reason }, 'تم الرفض وتحرير الموعد')}>{t('تأكيد الرفض')}</button><button type="button" className="btn-secondary btn-small" onClick={() => { setRej(null); setReason(''); }}>{t('تراجع')}</button></div>
            : <div className="payq-actions"><button type="button" className="btn-primary" style={{ padding: '9px 14px', fontSize: '.8rem' }} disabled={busy === x.bookingId || !x.methodLabel} data-confirm={x.bookingId} onClick={() => run(x.bookingId, '/confirm', {}, 'تم تأكيد استلام الدفع')}>{t('تم استلام الدفع')}</button>
              {x.state !== 'expired' && <button type="button" className="btn-danger" data-reject={x.bookingId} onClick={() => { setRej(x.bookingId); setReason(''); }}>{t('رفض')}</button>}</div>}</td>
        </tr>)}
      </tbody></table></div>}
    </div>
  );
}
