import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { useTick } from '../hooks/useTick';
import { EmptyState } from '../components/FormParts';
import { money, startOf } from '../utils/format';
import BookingQrModal from '../components/BookingQrModal';

const LABEL = { upcoming: ['confirmed', 'مؤكد'], past: ['done', 'منتهي'], cancelled: ['cancelled', 'ملغي'], pending: ['pending', 'بانتظار الدفع'] };
const WHO = { owner: 'ألغاه صاحب الملعب', admin: 'ألغته إدارة المنصة' };
const TABS = [['all', 'الكل'], ['pending', 'بانتظار الدفع'], ['upcoming', 'القادمة'], ['past', 'السابقة'], ['cancelled', 'الملغية']];
const kind = b => (b.status === 'cancelled' || b.status === 'expired') ? 'cancelled' : b.status === 'pending_payment' ? 'pending' : (startOf(b) <= new Date() ? 'past' : 'upcoming');

export default function MyBookings() {
  const { t, hourLabel, dateLabel } = useI18n();
  const store = useStore();
  const { toast } = useUI();
  const [tab, setTab] = useState('all');
  const [pending, setPending] = useState(null);
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState(null);
  useTick(60000);   // تحديث حالة الإلغاء/الانتهاء مع مرور الوقت

  const u = store.me, all = store.mine, rows = all.filter(b => tab === 'all' || kind(b) === tab);
  const yes = async () => {
    try { await store.cancelBooking(pending.id); toast('تم إلغاء الحجز'); } catch (err) { toast(err.message); }
    setOpen(false);
  };

  return (
    <>
      <div className="page-wrap">
        <p className="section-label">My Bookings</p>
        <div className="bookings-header" style={{ paddingTop: 0 }}><h1 className="section-title" style={{ fontSize: '2rem' }}>{t('حجوزاتي')}</h1><span id="countBadge">{t(all.length + ' حجز')}</span></div>
        <div className="tabs" id="tabs">{TABS.map(x => <button key={x[0]} className={'filter-tab' + (tab === x[0] ? ' active-tab' : '')} data-t={x[0]} onClick={() => setTab(x[0])}>{t(x[1])}</button>)}</div>
        <div id="list">
          {!rows.length
            ? <EmptyState msg={all.length ? 'لا توجد حجوزات في هذا القسم.' : 'لا توجد حجوزات بعد. احجز ملعبك الأول الآن!'}><Link className="btn-primary" to="/stadiums">{t('تصفّح الملاعب')}</Link></EmptyState>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr><th>{t('الملعب')}</th><th>{t('التاريخ')}</th><th>{t('الموعد')}</th><th>{t('السعر')}</th><th>{t('الحالة')}</th><th></th></tr></thead><tbody>
              {rows.map(b => {
                const k = kind(b), c = k === 'pending' ? { ok: true } : store.canCancel(b, u), l = b.status === 'expired' ? ['cancelled', 'انتهت مهلة الدفع'] : LABEL[k];
                return (
                  <tr key={b.id}>
                    <td data-label={t('الملعب')}><b style={{ color: 'var(--text)' }}>{t(b.stadiumName)}</b><br /><small className="hint">{b.id}</small>
                      {(k === 'upcoming' || k === 'past') && <><br /><button className="btn-secondary btn-small" data-qr={b.id} onClick={() => setQr(b)}>{t('رمز QR')}</button></>}</td>
                    <td data-label={t('التاريخ')}>{dateLabel(b.date)}</td>
                    <td data-label={t('الموعد')}>{hourLabel(b.hour) + ' – ' + hourLabel(b.hour + b.duration)}</td>
                    <td data-label={t('السعر')}>{money(b.price)}</td>
                    <td data-label={t('الحالة')}><span className={'status ' + l[0]}>{t(l[1])}</span>
                      {k === 'pending' && b.manualStatus === 'submitted' && <><br /><small className="hint">{t('بانتظار تأكيد المالك')}</small></>}
                      {b.refundStatus === 'owed' && <><br /><small className="hint" style={{ color: 'var(--yellow)' }}>{t('مبلغ مستحق لك: ')}{money(b.refundAmount)}</small></>}
                      {b.refundStatus === 'refunded' && <><br /><small className="hint"><i className="fa-solid fa-circle-check"></i> {t('تم رد المبلغ: ')}{money(b.refundAmount)}</small></>}
                      {k === 'upcoming' && b.paymentStatus === 'paid' && <><br /><small className="hint"><i className="fa-solid fa-circle-check"></i> {t('مدفوع')}</small></>}
                      {b.status === 'cancelled' && WHO[b.cancelledBy] && <><br /><small className="hint">{t(WHO[b.cancelledBy] + (b.cancelReason ? ': ' : ''))}{b.cancelReason && <span data-no-i18n>{b.cancelReason}</span>}</small></>}</td>
                    <td className="actions" data-label="">
                      {k === 'pending' && <><Link className="btn-primary" style={{ padding: '9px 14px', fontSize: '.8rem' }} to={'/checkout/' + b.id}>{t('ادفع الآن')}</Link>{' '}<button className="btn-danger" data-c={b.id} onClick={() => { setPending(b); setOpen(true); }}>{t('إلغاء')}</button></>}
                      {k === 'upcoming' && <>
                        <button className="btn-danger" data-c={b.id} disabled={!c.ok} title={c.ok ? undefined : t(c.why)} onClick={() => { setPending(b); setOpen(true); }}>{t('إلغاء')}</button>
                        {!c.ok && <small className="hint">{t(c.why)}</small>}
                      </>}
                    </td>
                  </tr>
                );
              })}
            </tbody></table></div>}
        </div>
      </div>
      <BookingQrModal booking={qr} onClose={() => setQr(null)} />
      <div className={'modal-overlay' + (open ? ' open' : '')} id="cancelModal"><div className="modal" role="dialog" aria-modal="true"><h3>{t('إلغاء الحجز؟')}</h3>
        <p className="hint" id="cancelText">{pending ? t(pending.stadiumName + ' — ' + dateLabel(pending.date) + ' ' + hourLabel(pending.hour)) : ''}</p>
        <div className="modal-actions"><button className="btn-cancel" id="cancelNo" type="button" onClick={() => setOpen(false)}>{t('تراجع')}</button><button className="btn-confirm" id="cancelYes" type="button" onClick={yes}>{t('نعم، ألغِ الحجز')}</button></div></div></div>
    </>
  );
}
