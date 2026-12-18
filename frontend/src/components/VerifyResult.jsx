/* نتيجة التحقق من حجز: تُستخدم في صفحة /v/:ref (بعد مسح QR) وفي صندوق التحقق بلوحة صاحب الملعب.
   كل البيانات من الخادم، وبلا اسم اللاعب أو هاتفه. */
import { useI18n } from '../context/I18nContext';
import { money } from '../utils/format';

const STATE = { confirmed: ['مؤكد', 'confirmed'], pending_payment: ['بانتظار الدفع', 'pending'], cancelled: ['ملغي', 'cancelled'], expired: ['انتهت مهلة الدفع', 'cancelled'] };

export default function VerifyResult({ booking: b }) {
  const { t, hourLabel, dateLabel } = useI18n();
  if (!b) return null;
  const st = STATE[b.status] || ['غير معروف', 'done'], good = b.status === 'confirmed' && b.upcoming;
  return (
    <div className="verify-result">
      <div className="verify-ico" style={{ color: good ? 'var(--green)' : 'var(--yellow)' }}>
        <i className={'fa-solid ' + (good ? 'fa-circle-check' : 'fa-circle-exclamation')}></i>
      </div>
      <h2 className="verify-title">{t(b.status === 'confirmed' ? (b.upcoming ? 'حجز مؤكد وساري' : 'حجز مؤكد (موعده مضى)') : 'هذا الحجز غير ساري')}</h2>
      <p className="verify-state"><span className={'status ' + st[1]}>{t(st[0])}</span></p>
      <dl className="pay-dl">
        <dt>{t('رمز التحقق')}</dt><dd><code className="pay-ref" data-no-i18n>{b.verifyCode || '—'}</code></dd>
        <dt>{t('رقم الحجز')}</dt><dd><code data-no-i18n>{b.id}</code></dd>
        <dt>{t('الملعب')}</dt><dd data-no-i18n>{b.stadiumName}</dd>
        <dt>{t('التاريخ')}</dt><dd>{dateLabel(b.date)}</dd>
        <dt>{t('الموعد')}</dt><dd>{hourLabel(b.hour) + ' – ' + hourLabel(b.hour + b.duration)}</dd>
        <dt>{t('الإجمالي')}</dt><dd>{money(b.price)}</dd>
      </dl>
    </div>
  );
}
