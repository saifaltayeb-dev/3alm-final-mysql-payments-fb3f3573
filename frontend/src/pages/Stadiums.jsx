import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import Seo from '../components/Seo';
import { useStore } from '../context/StoreContext';
import StadiumCard from '../components/StadiumCard';
import { EmptyState } from '../components/FormParts';
import { searchStadiums } from '../utils/format';
import StadiumMap from '../components/StadiumMap';
import { hasCoords } from '../utils/map';

const FILTERS = [['all', 'الكل'], ['11', 'Stadium 11'], ['7', '7-a-Side'], ['5', '5-a-Side'], ['indoor', 'Indoor'], ['available', 'متاح للحجز']];

export default function Stadiums() {
  const { t } = useI18n();
  const { stadiums } = useStore();
  const [sp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') || '');
  const [type, setType] = useState('all');
  const [f, setF] = useState('all');
  const [view, setView] = useState('list');

  let list = searchStadiums(stadiums, q, type);
  if (f === 'available') list = list.filter(s => s.bookable);
  else if (f !== 'all') list = list.filter(s => s.type === f);
  const reset = () => { setQ(''); setType('all'); setF('all'); };

  return (
    <>
      <div className="page-hero"><div><p className="section-label">Browse All</p><h1>{t('اختر ')}<em>{t('ملعبك')}</em></h1></div>
        <p style={{ color: 'var(--text-muted)', maxWidth: '320px', fontSize: '.9rem' }}>{t('أفضل الملاعب المتاحة للحجز — قارن الأسعار واحجز مباشرة.')}</p></div>
      <div className="page-search"><form className="search-card" id="stSearch" role="search" noValidate onSubmit={e => e.preventDefault()}>
        <label className="search-field"><i className="fa-solid fa-magnifying-glass"></i><input type="search" name="q" id="stSearchQ" value={q} onChange={e => setQ(e.target.value)} placeholder={t('ابحث باسم الملعب أو الموقع (مثال: سوهاج)')} aria-label={t('بحث عن ملعب')} /></label>
        <label className="search-field" style={{ maxWidth: '170px' }}><i className="fa-solid fa-futbol"></i>
          <select name="type" aria-label={t('نوع الملعب')} value={type} onChange={e => setType(e.target.value)}>
            <option value="all">{t('كل الأنواع')}</option><option value="11">Stadium 11</option><option value="7">7-a-Side</option><option value="5">5-a-Side</option><option value="indoor">Indoor</option>
          </select></label>
        <button className="btn-search" type="submit"><i className="fa-solid fa-magnifying-glass"></i>{t(' بحث')}</button>
      </form></div>
      <div className="filter-bar has-toggle" id="filters">
        {FILTERS.map(x => <button key={x[0]} className={'filter-btn' + (f === x[0] ? ' active' : '')} data-f={x[0]} onClick={() => setF(x[0])}>{t(x[1])}</button>)}
        <div className="view-toggle" role="group" aria-label={t('طريقة العرض')}>
          <button type="button" id="viewList" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}><i className="fa-solid fa-table-cells-large"></i>{t('قائمة')}</button>
          <button type="button" id="viewMap" className={view === 'map' ? 'on' : ''} aria-pressed={view === 'map'} onClick={() => setView('map')}><i className="fa-solid fa-map"></i>{t('خريطة')}</button>
        </div>
      </div>
      {view === 'map' && <>
        <StadiumMap list={list} />
        {list.some(s => !hasCoords(s)) && <h3 className="nomap-title">{t('ملاعب بدون موقع على الخريطة')}</h3>}
        {list.some(s => !hasCoords(s)) && <div className="stadiums-grid" id="gridNoMap">{list.filter(s => !hasCoords(s)).map(s => <StadiumCard key={s.id} s={s} />)}</div>}
      </>}
      {view === 'list' && <div className="stadiums-grid" id="grid" aria-live="polite">
        {list.length ? list.map(s => <StadiumCard key={s.id} s={s} />)
          : <EmptyState msg="لا توجد ملاعب مطابقة. جرّب تغيير كلمات البحث أو الفلتر."><button className="btn-primary" id="resetF" type="button" onClick={reset}>{t('إعادة ضبط')}</button></EmptyState>}
      </div>}
    </>
  );
}
