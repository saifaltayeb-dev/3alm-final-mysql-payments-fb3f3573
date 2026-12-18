import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { CONFIG } from '../config';
import { imgUrl, money } from '../utils/format';
import MapButton from './MapButton';
import { hasCoords, osmEmbed, osmLink } from '../utils/map';

/* نافذة تفاصيل الملعب + معرض الصور (نفس عناصر ensureModal/openDetails الأصلية ومعرّفاتها) */
export default function StadiumModal() {
  const { t, loc, hourLabel } = useI18n();
  const { stadium } = useStore();
  const { details, closeDetails } = useUI();
  const [i, setI] = useState(0);
  const s = details.id ? stadium(details.id) : null;
  const imgs = s ? (s.images && s.images.length ? s.images : [s.image]) : [];
  const many = imgs.length > 1;
  const pathname = useLocation().pathname;

  useEffect(() => { setI(0); }, [details.id, details.open]);
  useEffect(() => { closeDetails(); }, [pathname, closeDetails]);
  const step = d => { if (imgs.length > 1) setI(x => (x + d + imgs.length) % imgs.length); };

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') closeDetails();
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && details.open) step((e.key === 'ArrowRight') === (document.documentElement.dir === 'ltr') ? 1 : -1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!s) return null;
  return (
    <div className={'modal-overlay' + (details.open ? ' open' : '')} id="stadium-modal" onClick={e => { if (e.target === e.currentTarget) closeDetails(); }}>
      <div className="sm-inner" role="dialog" aria-modal="true">
        <div className="sm-hero" style={{ padding: 0, overflow: 'hidden' }}>
          <img id="sm-img" src={imgUrl(imgs[i])} alt={t(s.name)} style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute', inset: 0 }} />
          <div className="sm-hero-overlay"></div>
          <button type="button" className="sm-nav prev" id="sm-prev" aria-label={t('الصورة السابقة')} hidden={!many} onClick={() => step(-1)}><span>‹</span></button>
          <button type="button" className="sm-nav next" id="sm-next" aria-label={t('الصورة التالية')} hidden={!many} onClick={() => step(1)}><span>›</span></button>
          <span className="sm-count" id="sm-count" hidden={!many}>{(i + 1) + ' / ' + imgs.length}</span>
          <button className="sm-close-btn" id="sm-close" aria-label={t('إغلاق')} onClick={closeDetails}><i className="fa-solid fa-xmark"></i></button>
        </div>
        <div className="sm-body">
          <div className="sm-head">
            <div>
              <div className="sm-title" id="sm-name">{t(s.name)}</div>
              <div className="sm-location"><i className="fa-solid fa-location-dot" style={{ color: 'var(--green)', marginLeft: '5px' }}></i><span id="sm-location">{t(loc(s))}</span><MapButton s={s} /></div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
              <span id="sm-status" className={'sm-status-badge ' + (s.bookable ? 'sm-badge-available' : 'sm-badge-full')}>{t(s.bookable ? '● متاح للحجز' : '● محجوز بالكامل')}</span>
              <span className="sm-rating" id="sm-rating">{t(s.rating > 0 ? '★ ' + s.rating.toFixed(1) : 'جديد')}</span>
            </div>
          </div>
          <div className="sm-divider"></div>
          <div className="sm-stats-row">
            <div className="sm-stat"><div className="sk">{t('النوع')}</div><div className="sv" id="sm-type">{t(s.typeLabel)}</div></div>
            <div className="sm-stat"><div className="sk">{t('اللاعبون')}</div><div className="sv" id="sm-players">{t(s.players + ' لاعب')}</div></div>
            <div className="sm-stat"><div className="sk">{t('التقييم')}</div><div className="sv" id="sm-rating2">{t(s.rating > 0 ? s.rating.toFixed(1) : '—')}</div></div>
          </div>
          <p className="sm-desc" id="sm-desc">{t(s.desc)}</p>
          <div className="sm-features-wrap" id="sm-features">{s.features.map((f, k) => <span key={k} className="sm-feature-tag">{t(f)}</span>)}</div>
          {hasCoords(s) && <div className="sm-map" id="sm-map"><h4><i className="fa-solid fa-location-dot" style={{ color: 'var(--green)' }}></i> {t('الموقع على الخريطة')}</h4>
            {details.open && <iframe className="osm-frame" title={t('خريطة موقع الملعب')} src={osmEmbed(s.lat, s.lng)} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin"></iframe>}
            <a className="osm-open" href={osmLink(s.lat, s.lng)} target="_blank" rel="noopener noreferrer"><i className="fa-solid fa-up-right-from-square"></i> {t('فتح في OpenStreetMap')}</a></div>}
          <div className="sm-divider"></div>
          <div className="sm-info-grid">
            <div className="sm-info-item"><div className="ik">{t('ساعات العمل')}</div><div className="iv" id="sm-hours">{hourLabel(s.open) + ' – ' + hourLabel(s.close)}</div></div>
            <div className="sm-info-item"><div className="ik">{t('نوع الأرض')}</div><div className="iv" id="sm-surface">{t(s.surface)}</div></div>
            <div className="sm-info-item"><div className="ik">{t('المساحة')}</div><div className="iv" id="sm-size">{t(s.size)}</div></div>
            <div className="sm-info-item"><div className="ik">{t('الإلغاء')}</div><div className="iv">{t('مجاني قبل ' + CONFIG.cancelHoursBefore + ' ساعة')}</div></div>
          </div>
        </div>
        <div className="sm-footer">
          <div><div className="sm-price-big" id="sm-price">{money(s.price)}</div><div className="sm-price-label">{t('لكل ساعة')}</div></div>
          {s.bookable
            ? <Link id="sm-book" className="btn-primary sm-book" to={'/booking?stadium=' + encodeURIComponent(s.id)}>{t('احجز الآن')}</Link>
            : <a id="sm-book" className="btn-primary sm-book" aria-disabled="true" style={{ opacity: '.45' }}>{t('غير متاح')}</a>}
        </div>
      </div>
    </div>
  );
}
