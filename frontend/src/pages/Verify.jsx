/* صفحة التحقق من الحجز: يفتحها صاحب الملعب بكاميرا الموبايل بعد مسح رمز QR (الرابط /v/<رقم الحجز>).
   عامة بلا تسجيل دخول، وتقرأ من /api/verify/<رقم الحجز أو رمز التحقق> الذي لا يعيد اسم اللاعب ولا هاتفه. */
import { Link, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useDetail } from '../components/PaymentParts';
import VerifyResult from '../components/VerifyResult';

export default function Verify() {
  const { ref } = useParams();
  const { t } = useI18n();
  const { loading, error, status, data } = useDetail('/api/verify/' + encodeURIComponent(ref || ''));

  let body;
  if (loading) body = <div className="pay-center"><div className="pay-spinner" aria-hidden="true"></div><p className="hint">{t('جاري التحقق...')}</p></div>;
  else if (error || !data) body = <div className="verify-result">
    <div className="verify-ico" style={{ color: 'var(--red)' }}><i className="fa-solid fa-circle-xmark"></i></div>
    <h2 className="verify-title">{t(status === 404 ? 'لا يوجد حجز بهذا الرمز' : 'تعذّر التحقق الآن')}</h2>
    <p className="hint" style={{ textAlign: 'center' }}>{t(error)}</p>
  </div>;
  else body = <VerifyResult booking={data.booking} />;

  return (
    <div className="page-wrap narrow">
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '20px' }}>{t('التحقق من الحجز')}</h1>
      <div className="panel">{body}</div>
      <p className="hint" style={{ marginTop: '14px', textAlign: 'center' }}>{t('هذه الصفحة تعرض بيانات الموعد فقط للتأكد من صحة الحجز. لا تُظهر بيانات اللاعب.')}</p>
      <div style={{ textAlign: 'center', marginTop: '14px' }}><Link className="btn-secondary" to="/">{t('العودة للرئيسية')}</Link></div>
    </div>
  );
}
