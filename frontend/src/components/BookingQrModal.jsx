/* نافذة رمز الحجز: تعرض رمز QR الذي يمسحه صاحب الملعب للتحقق من الحجز.
   محتوى الرمز رابط لصفحة التحقق /v/<رقم الحجز>، فيعمل مع كاميرا أي موبايل بلا تطبيق. */
import { useEffect } from 'react';
import { useI18n } from '../context/I18nContext';
import QrCode from './QrCode';

export const qrValue = id => (typeof window === 'undefined' ? '' : window.location.origin + '/v/' + encodeURIComponent(id));

export default function BookingQrModal({ booking, onClose, hint }) {
  const { t, hourLabel, dateLabel } = useI18n();
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!booking) return null;
  return (
    <div className="modal-overlay open" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal qr-modal" role="dialog" aria-modal="true" aria-label={t('رمز الحجز')}>
        <h3>{t('رمز الحجز')}</h3>
        <p className="hint">{t(hint || 'اعرض هذا الرمز لصاحب الملعب عند الوصول ليتحقق من حجزك.')}</p>
        <div className="qr-box"><QrCode value={qrValue(booking.id)} size={210} label={t('رمز الحجز')} /></div>
        {booking.verifyCode && <p className="qr-code"><span>{t('رمز التحقق')}</span><b data-no-i18n>{booking.verifyCode}</b></p>}
        <p className="qr-ref"><code data-no-i18n>{booking.id}</code></p>
        <p className="hint">{t(booking.stadiumName)}<br />{dateLabel(booking.date)} · {hourLabel(booking.hour)} – {hourLabel(booking.hour + booking.duration)}</p>
        <div className="modal-actions"><button className="btn-cancel" type="button" onClick={onClose}>{t('إغلاق')}</button></div>
      </div>
    </div>
  );
}
