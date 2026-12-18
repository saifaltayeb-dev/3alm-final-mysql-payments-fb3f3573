import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';

/* صفحة جديدة: في الأصل كان كل مسار ملف HTML مستقلًا، أما مع الموجّه فنحتاج صفحة لمسار غير موجود */
export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="page-wrap narrow"><div className="panel gate"><h2>{t('الصفحة غير موجودة')}</h2><p>{t('الرابط الذي فتحته غير صحيح.')}</p><Link className="btn-primary" to="/">{t('العودة للرئيسية')}</Link></div></div>
  );
}
