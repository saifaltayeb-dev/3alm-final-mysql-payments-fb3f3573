import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { imgUrl, money } from '../utils/format';
import MapButton from './MapButton';

/* كرت ملعب — نفس بنية UI.card الأصلية (نفس الأصناف والخصائص) */
export default function StadiumCard({ s }) {
  const { t, loc } = useI18n();
  const { freeSlotsToday } = useStore();
  const { openDetails } = useUI();

  const rating = s.rating > 0
    ? <span className="badge badge-green">{'★ ' + s.rating.toFixed(1)}</span>
    : <span className="badge badge-yellow">{t('جديد')}</span>;

  let avail;
  if (!s.bookable) avail = <span className="badge badge-red">{t('محجوز بالكامل')}</span>;
  else {
    const n = freeSlotsToday(s);
    if (n === 0) avail = <span className="badge badge-red">{t('مكتمل اليوم')}</span>;
    else if (n <= 3) avail = <span className="badge badge-yellow">{t('متبقي ' + n + ' مواعيد اليوم')}</span>;
    else avail = <span className="badge badge-green"><span className="dot"></span>{t(' متاح')}</span>;
  }

  return (
    <div className="s-card" data-id={s.id}>
      <div className="s-img" style={{ padding: 0, position: 'relative' }}>
        <img src={imgUrl(s.image)} alt={t(s.name)} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        <div className="s-img-overlay"></div>
        <div className="s-rating-badge">{rating}</div>
        <div className="s-avail-badge">{avail}</div>
      </div>
      <div className="s-body">
        <div className="s-name">{t(s.name)}</div>
        <div className="s-meta">
          <div className="s-meta-row">{t('📍 ' + loc(s))}<MapButton s={s} /></div>
          <div className="s-meta-row">{t('👥 حتى ' + s.players + ' لاعب · ' + s.typeLabel)}</div>
        </div>
        <div className="s-features">{s.features.map((f, i) => <span key={i} className="s-feature">{t(f)}</span>)}</div>
      </div>
      <div className="s-footer">
        <div className="s-price">{money(s.price) + ' '}<span>{t('/ ساعة')}</span></div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn-details" data-details={s.id} onClick={() => openDetails(s.id)}>{t('التفاصيل')}</button>
          {s.bookable
            ? <Link className="btn-primary" to={'/booking?stadium=' + encodeURIComponent(s.id)}>{t('احجز الآن')}</Link>
            : <button className="btn-secondary" style={{ padding: '10px 16px', fontSize: '.8rem' }} disabled>{t('محجوز')}</button>}
        </div>
      </div>
    </div>
  );
}
