import { Link, Navigate, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { BookingSummary, PayState, useAuthRedirect, useDetail } from '../components/PaymentParts';
import { money } from '../utils/format';

/* لا تُعرض إلا إذا أكّد الخادم أن الدفع "paid" والحجز "confirmed"؛ غير ذلك يُعاد العميل لصفحة التحقق. */
export default function PaymentSuccess() {
  const { paymentId } = useParams();
  const redirect = useAuthRedirect();
  const { t } = useI18n();
  const { loading, error, status, data } = useDetail('/api/payments/' + encodeURIComponent(paymentId));
  if (redirect) return redirect;
  if (loading || error || !data) return <div className="page-wrap narrow"><PayState loading={loading} error={error} status={status} /></div>;
  if (!data.payment || data.payment.status !== 'paid' || data.booking.status !== 'confirmed') return <Navigate replace to={'/payment/result/' + paymentId} />;
  return (
    <div className="page-wrap mid">
      <div className="panel success-box pay-hero"><div className="big"><i className="fa-solid fa-circle-check"></i></div><h2>{t('تم الدفع وتأكيد حجزك')}</h2>
        <p className="hint">{t('تم التحقق من الدفع بنجاح. نراك في الملعب!')}</p>
        <div className="pay-paid"><span>{t('المبلغ المدفوع')}</span><b>{money(data.payment.amount)}</b></div></div>
      <BookingSummary d={data}>
        <div className="pay-actions"><Link className="btn-primary" to="/my-booking">{t('عرض حجوزاتي')}</Link><Link className="btn-secondary" to="/">{t('العودة للرئيسية')}</Link></div>
      </BookingSummary>
    </div>
  );
}
