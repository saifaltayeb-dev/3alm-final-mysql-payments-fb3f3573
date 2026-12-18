import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import Seo from '../components/Seo';
import { useStore } from '../context/StoreContext';
import StadiumCard from '../components/StadiumCard';
import { EmptyState } from '../components/FormParts';
import { searchStadiums } from '../utils/format';
import { CONFIG } from '../config';

export default function Home() {
  const { t } = useI18n();
  const { stadiums: all, stats: S } = useStore();
  const form = useRef(null), sec = useRef(null), scrollNext = useRef(false);
  const [applied, setApplied] = useState({ q: '', type: 'all' });
  const active = !!(applied.q.trim() || (applied.type && applied.type !== 'all'));
  const list = active ? searchStadiums(all, applied.q, applied.type) : [];
  const featured = useMemo(() => all.slice().sort((a, b) => b.rating - a.rating).slice(0, 3), [all]);
  const min = all.length ? Math.min.apply(null, all.map(s => s.price)) : 0;

  useEffect(() => { if (scrollNext.current && active && sec.current) sec.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); scrollNext.current = false; }, [applied, active]);

  const submit = e => { e.preventDefault(); scrollNext.current = true; setApplied({ q: form.current.q.value, type: form.current.type.value }); };
  const clear = () => { form.current.reset(); setApplied({ q: '', type: 'all' }); };
  const stats = [[all.length, 'ملاعب متاحة على المنصة'], [S.bookings, 'حجز مؤكد'], [S.players, 'لاعب مسجّل'], ['من ' + min, CONFIG.currency + ' للساعة']];

  return (
    <>
      <section className="hero">
        <div className="hero-bg"></div><div className="hero-pitch"></div><div className="hero-orb"></div>
        <div className="hero-content">
          <div className="hero-badge"><span></span>{t(' احجز ملعبك في دقيقة')}</div>
          <h1>{t('ابحث عن ملعبك')}<br /><em>{t('واحجز الآن')}</em></h1>
          <p className="hero-sub">{t('قارن الأسعار، شاهد المواعيد المتاحة، وأكّد حجزك أونلاين. ملاعب في سوهاج بكل الأحجام والأنواع.')}</p>
          <form className="search-card" id="homeSearch" ref={form} role="search" noValidate onSubmit={submit}>
            <label className="search-field"><i className="fa-solid fa-magnifying-glass"></i><input type="search" name="q" id="homeSearchQ" placeholder={t('ابحث باسم الملعب أو الموقع (مثال: سوهاج)')} aria-label={t('بحث عن ملعب')} /></label>
            <label className="search-field" style={{ maxWidth: '170px' }}><i className="fa-solid fa-futbol"></i>
              <select name="type" aria-label={t('نوع الملعب')} defaultValue="all">
                <option value="all">{t('كل الأنواع')}</option><option value="11">Stadium 11</option><option value="7">7-a-Side</option><option value="5">5-a-Side</option><option value="indoor">Indoor</option>
              </select></label>
            <button className="btn-search" type="submit"><i className="fa-solid fa-magnifying-glass"></i>{t(' بحث')}</button>
          </form>
        </div>
      </section>
      <div className="stats-row" id="statsRow">
        {stats.map((x, i) => <div className="stat-item" key={i}><div className="stat-number">{t(String(x[0]))}</div><div className="stat-label">{t(x[1])}</div></div>)}
      </div>
      <section className="section" id="resultsSection" ref={sec} hidden={!active}>
        <div className="results-head"><h2 className="section-title" id="resultsTitle">{t(list.length ? 'نتائج البحث (' + list.length + ')' : 'نتائج البحث')}</h2><button className="btn-details" id="clearSearch" type="button" onClick={clear}>{t('مسح البحث')}</button></div>
        <div className="cards-3" id="results" aria-live="polite">
          {list.length ? list.map(s => <StadiumCard key={s.id} s={s} />)
            : <div style={{ gridColumn: '1/-1' }}><EmptyState msg={'لا توجد ملاعب تطابق «' + (applied.q.trim() || 'هذا الفلتر') + '». جرّب اسمًا أو منطقة أخرى.'}><Link className="btn-primary" to="/stadiums">{t('عرض كل الملاعب')}</Link></EmptyState></div>}
        </div>
      </section>
      <section className="section" id="featuredSection" hidden={active}>
        <div className="section-header"><div><span className="section-label">Top Rated</span><h2 className="section-title">{t('الأعلى تقييمًا')}</h2></div><Link className="section-link" to="/stadiums">{t('كل الملاعب ')}<i className="fa-solid fa-arrow-left"></i></Link></div>
        <div className="cards-3" id="featured">{featured.map(s => <StadiumCard key={s.id} s={s} />)}</div>
      </section>
      <section className="how-section">
        <span className="section-label">How it works</span><h2 className="section-title">{t('كيف تحجز؟')}</h2>
        <div className="steps-grid">
          <div className="step-card"><span className="step-num">1</span><div className="step-icon-wrap"><i className="fa-solid fa-magnifying-glass"></i></div><h3>{t('ابحث')}</h3><p>{t('اكتب اسم الملعب أو المنطقة، أو تصفّح كل الملاعب حسب النوع.')}</p></div>
          <div className="step-card"><span className="step-num">2</span><div className="step-icon-wrap"><i className="fa-regular fa-clock"></i></div><h3>{t('اختر الموعد')}</h3><p>{t('المواعيد المحجوزة تظهر معطّلة، فتختار فقط من المتاح.')}</p></div>
          <div className="step-card"><span className="step-num">3</span><div className="step-icon-wrap"><i className="fa-solid fa-check"></i></div><h3>{t('أكّد الحجز')}</h3><p>{t('تصلك رسالة تأكيد برقم الحجز، وتجد حجوزاتك في صفحة «حجوزاتي».')}</p></div>
        </div>
      </section>
    </>
  );
}
