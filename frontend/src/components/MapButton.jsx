import { useI18n } from '../context/I18nContext';
import { hasCoords, osmLink } from '../utils/map';

/* زر الخريطة: رابط عادي يفتح موقع الملعب على OpenStreetMap في تبويب جديد. لا يظهر إن لم تُحدَّد إحداثيات (لا رابط مكسور). */
export default function MapButton({ s, className = '' }) {
  const { t } = useI18n();
  if (!hasCoords(s)) return null;
  return <a className={'map-btn ' + className} href={osmLink(s.lat, s.lng)} target="_blank" rel="noopener noreferrer" aria-label={t('فتح موقع الملعب على الخريطة')} title={t('فتح موقع الملعب على الخريطة')} onClick={e => e.stopPropagation()}>
    <i className="fa-solid fa-map-location-dot" aria-hidden="true"></i> {t('الخريطة')}</a>;
}
