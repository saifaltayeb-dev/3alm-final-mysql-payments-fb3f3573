import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';

export default function About() {
  const { t } = useI18n();
  const { stadiums, stats: S } = useStore();
  const stats = [[stadiums.length, 'ملاعب'], [S.bookings, 'حجز مؤكد'], [S.players, 'لاعب مسجّل']];
  return (
    <>
      <section className="hero about-hero">
        <div className="hero-bg"></div><div className="hero-pitch"></div>
        <div className="hero-content"><div className="hero-badge"><span></span>{t(' من نحن')}</div>
          <h1>{t('الملعب المناسب')}<br /><em>{t('في الوقت المناسب')}</em></h1>
          <p className="hero-sub">{t('3ALM ELSHABAB منصة لحجز ملاعب كرة القدم في سوهاج أونلاين. هدفنا أن توفّر على اللاعبين مكالمات الاستفسار وتعارض المواعيد، وأن تمنح أصحاب الملاعب جدول حجوزات واضحًا ومنظمًا.')}</p></div>
      </section>
      <section className="how-section"><span className="section-label">What we do</span><h2 className="section-title">{t('ماذا تقدّم المنصة؟')}</h2>
        <div className="steps-grid">
          <div className="step-card"><div className="step-icon-wrap"><i className="fa-solid fa-magnifying-glass-location"></i></div><h3>{t('ابحث عن الملاعب')}</h3><p>{t('ابحث بالاسم أو الموقع وتصفّح الملاعب حسب النوع: 11 لاعب، 7، خماسي، أو مغطّى.')}</p></div>
          <div className="step-card"><div className="step-icon-wrap"><i className="fa-solid fa-tags"></i></div><h3>{t('قارن الأسعار')}</h3><p>{t('سعر الساعة وتقييم وتجهيزات كل ملعب في مكان واحد، لتختار ما يناسب ميزانية فريقك.')}</p></div>
          <div className="step-card"><div className="step-icon-wrap"><i className="fa-regular fa-calendar-check"></i></div><h3>{t('اعرف المواعيد واحجز')}</h3><p>{t('تعرف المواعيد المتاحة فورًا، وتحجز أونلاين بدون تعارض مع حجز آخر.')}</p></div>
        </div></section>
      <div className="stats-row" id="aboutStats">
        {stats.map((x, i) => <div className="stat-item" key={i}><div className="stat-number">{x[0]}</div><div className="stat-label">{t(x[1])}</div></div>)}
      </div>
      <section className="section" style={{ textAlign: 'center' }}><h2 className="section-title" style={{ marginBottom: '16px' }}>{t('جاهز للمباراة؟')}</h2><Link className="btn-primary" to="/stadiums">{t('تصفّح الملاعب')}</Link></section>
    </>
  );
}
