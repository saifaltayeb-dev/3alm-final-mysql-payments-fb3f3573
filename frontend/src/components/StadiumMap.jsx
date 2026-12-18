import { useMemo } from 'react';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { hasCoords } from '../utils/map';
import { money } from '../utils/format';

/* خريطة تخطيطية (بدون بلاطات خرائط): كل ملعب دبوس موضعه من إحداثياته الحقيقية على شبكة خفيفة.
   الدبوس يعرض السعر؛ التمرير أو التركيز بلوحة المفاتيح يُظهر الاسم، والضغط يفتح تفاصيل الملعب. المواقع نسبية وليست بمقياس رسم. */
export default function StadiumMap({ list }) {
  const { t } = useI18n(), { openDetails } = useUI();
  const pts = useMemo(() => {
    const withC = list.filter(hasCoords); if (!withC.length) return [];
    const midLat = withC.reduce((n, s) => n + s.lat, 0) / withC.length, k = Math.cos(midLat * Math.PI / 180);
    const xs = withC.map(s => s.lng * k), ys = withC.map(s => s.lat);
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const span = Math.max(x1 - x0, y1 - y0, 0.01);   // نقطة واحدة أو نقاط متقاربة جدًا: لا نكبّر الفروق
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = span / 2 * 1.35;
    return withC.map(s => ({ s, left: 50 + ((s.lng * k - cx) / half) * 42, top: 50 - ((s.lat - cy) / half) * 40 }));
  }, [list]);
  const off = list.length - pts.length;
  return (
    <div className="smap-wrap">
      <div className="smap" role="group" aria-label={t('خريطة تخطيطية للملاعب')}>
        <span className="smap-north" aria-hidden="true">N<i className="fa-solid fa-arrow-up"></i></span>
        {pts.map(p => (
          <button key={p.s.id} type="button" className="smap-pin" style={{ left: p.left + '%', top: p.top + '%' }} data-pin={p.s.id} onClick={() => openDetails(p.s.id)}
            aria-label={t(p.s.name) + ' - ' + money(p.s.price)}>
            <span className="smap-price">{money(p.s.price)}</span>
            <span className="smap-tip" role="tooltip"><b data-no-i18n>{t(p.s.name)}</b><small>{t('اضغط لفتح التفاصيل')}</small></span>
          </button>
        ))}
        {!pts.length && <p className="smap-empty hint">{t('لا توجد ملاعب لها موقع محدد على الخريطة بعد.')}</p>}
      </div>
      <p className="hint smap-note"><i className="fa-solid fa-circle-info"></i> {t('هذه خريطة تخطيطية: المواقع نسبية وليست بمقياس رسم حقيقي. لفتح الموقع الفعلي استخدم زر «الخريطة» في كل ملعب.')}
        {off > 0 && <> {t('الملاعب التي لم يُحدَّد موقعها تظهر في القائمة أسفل الخريطة فقط.')}</>}</p>
    </div>
  );
}
