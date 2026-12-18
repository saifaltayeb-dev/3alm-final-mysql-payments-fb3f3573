/* صفحة ملعب عامة على رابط خاص (/stadium/<id>) — تظهر في نتائج جوجل وفي خريطة الموقع. */
import { Link, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { money } from '../utils/format';
import Seo from '../components/Seo';

export default function StadiumPage() {
  const { id } = useParams();
  const { t, loc } = useI18n();
  const { stadiums, ready } = useStore();
  const s = (stadiums || []).find(x => x.id === id);
  if (!s) {
    return (
      <div className="page-wrap stadium-page-wrap"><div className="panel">
        <h1 className="section-title">{ready ? t('الملعب غير موجود') : t('جارٍ التحميل...')}</h1>
        {ready && <p className="hint">{t('الرابط غلط أو الملعب اتشال. ')}<Link to="/stadiums">{t('شوف كل الملاعب')}</Link></p>}
      </div></div>
    );
  }
  const img = (s.images && s.images[0]) || '/images/stadium-a.jpg';
  return (
    <div className="page-wrap stadium-page-wrap">
      <Seo title={s.name + ' — ' + t('حجز ملعب في سوهاج')} description={t('احجز') + ' ' + s.name + ' — ' + loc(s) + ' — ' + money(s.price) + ' ' + t('للساعة')} canonical={'/stadium/' + s.id} image={img} />
      <div className="panel">
        <p className="section-label">Stadium</p>
        <h1 className="section-title" data-no-i18n>{s.name}</h1>
        <img className="stadium-hero" src={img} alt={s.name} loading="lazy" />
        <ul className="stadium-facts">
          <li><i className="fa-solid fa-location-dot"></i> <span data-no-i18n>{loc(s)}</span></li>
          <li><i className="fa-solid fa-money-bill"></i> {money(s.price)} {t('للساعة')}</li>
          <li><i className="fa-solid fa-futbol"></i> {s.typeLabel || s.type} · {t('لاعبين')}: {s.players}</li>
          <li><i className="fa-solid fa-clock"></i> {t('متاح من')} {s.open}:00 {t('إلى')} {s.close}:00</li>
        </ul>
        {s.features && s.features.length > 0 && <p className="hint">{s.features.join(' · ')}</p>}
        <div className="modal-actions" style={{ marginTop: '16px' }}>
          <Link className="btn-primary" to={'/booking?stadium=' + encodeURIComponent(s.id)}>{t('احجز الآن')}</Link>
          <Link className="btn-secondary" to="/stadiums">{t('كل الملاعب')}</Link>
        </div>
      </div>
    </div>
  );
}
