import { Link, Navigate, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { BookingSummary, PayState, useAuthRedirect, useDetail } from '../components/PaymentParts';

const MSG = {
  failed: ['لم تكتمل عملية الدفع', 'تعذّر إتمام الدفع (مثلًا رُفضت البطاقة أو أُلغيت العملية). لم يتم تأكيد حجزك ولم يُخصم منك أي مبلغ.'],
  cancelled: ['تم إلغاء الدفع', 'تم إلغاء عملية الدفع وإلغاء الحجز. لم يتم تأكيد الحجز ولم يُخصم أي مبلغ.'],
  expired: ['انتهت مهلة الدفع', 'انتهت مهلة إتمام الدفع وتم تحرير الموعد. لم يتم تأكيد الحجز.']
};
export default function PaymentFailed() {
  const { paymentId } = useParams();
  const redirect = useAuthRedirect();
  const { t } = useI18n();
  const { loading, error, status, data } = useDetail('/api/payments/' + encodeURIComponent(paymentId));
  if (redirect) return redirect;
  if (loading || error || !data) return <div className="page-wrap narrow"><PayState loading={loading} error={error} status={status} /></div>;
  const s = data.payment ? data.payment.status : 'failed';
  if (s === 'paid') return <Navigate replace to={'/payment/success/' + paymentId} />;
  if (s === 'pending') return <Navigate replace to={'/payment/result/' + paymentId} />;
  const m = MSG[s] || MSG.failed;
  return (
    <div className="page-wrap mid">
      <div className="panel success-box pay-hero"><div className="big pay-ico bad"><i className="fa-solid fa-circle-xmark"></i></div><h2>{t(m[0])}</h2><p className="hint">{t(m[1])}</p>
        <p className="hint" style={{ marginTop: '10px' }}>{t('رقم الحجز: ')}<code>{data.booking.id}</code></p></div>
      <BookingSummary d={data}>
        <div className="pay-actions">
          {data.canPay ? <Link className="btn-primary" to={'/checkout/' + data.booking.id}>{t('إعادة محاولة الدفع')}</Link>
            : <Link className="btn-primary" to={'/booking?stadium=' + encodeURIComponent(data.stadium.id)}>{t('احجز موعدًا جديدًا')}</Link>}
          <Link className="btn-secondary" to="/my-booking">{t('حجوزاتي')}</Link>
        </div>
      </BookingSummary>
    </div>
  );
}
