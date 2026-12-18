import { useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from './FormParts';
import { CONFIG } from '../config';
import { latOk, lngOk, num, osmEmbed, osmLink } from '../utils/map';

/* نموذج بيانات الملعب (يستخدمه المالك والمسؤول) — بديل UI.stadiumForm/UI.stadiumBody الأصليين */
const RULES = { name: [R.required, R.min(3)], address: [R.required, R.min(3)], price: [R.required, x => +x >= 1 ? '' : 'أدخل سعرًا صحيحًا للساعة'] };
const TYPES = [['11', 'Stadium 11'], ['7', '7-a-Side'], ['5', '5-a-Side'], ['indoor', 'Indoor']];

export function HourOptions({ from, to }) {
  const { hourLabel } = useI18n();
  const o = []; for (let h = from; h <= to; h++) o.push(<option key={h} value={h}>{hourLabel(h)}</option>);
  return o;
}

const fromStadium = (s, loc) => ({ name: s.name, address: loc(s), type: s.type, price: String(s.price), open: String(s.open), close: String(s.close),
  surface: s.surface, size: s.size, desc: s.desc, features: s.features.join(', '), bookable: !!s.bookable, published: !!s.published,
  lat: s.lat == null ? '' : String(s.lat), lng: s.lng == null ? '' : String(s.lng) });
const PAIR = /^\s*(-?\d+(?:\.\d+)?)\s*[,،;\s]\s*(-?\d+(?:\.\d+)?)\s*$/;   // لصق "26.55, 31.69" في أي من الحقلين يملأ الاثنين

/* version: يزداد عند إعادة التحميل من الخادم فيُعاد ضبط الحقول على القيم المحفوظة (كما كان يُعاد رسم النموذج) */
export default function StadiumForm({ stadium: s, formId, version = 0, onSave }) {
  const { t, loc } = useI18n();
  const v = useValidation(RULES);
  const [f, setF] = useState(() => fromStadium(s, loc));
  useEffect(() => { setF(fromStadium(s, loc)); /* eslint-disable-next-line */ }, [version, s.id]);
  const set = k => e => setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const id = n => formId + '_' + n;
  const setCoord = k => e => { const m = PAIR.exec(e.target.value); if (m) setF(x => ({ ...x, lat: m[1], lng: m[2] })); else setF(x => ({ ...x, [k]: e.target.value })); };
  const blank = x => String(x).trim() === '';
  const locErr = blank(f.lat) && blank(f.lng) ? '' : (blank(f.lat) || blank(f.lng)) ? 'أدخل خط العرض وخط الطول معًا (أو اتركهما فارغين)'
    : !latOk(f.lat) ? 'خط العرض يجب أن يكون رقمًا بين -90 و 90' : !lngOk(f.lng) ? 'خط الطول يجب أن يكون رقمًا بين -180 و 180' : '';
  const locValid = !blank(f.lat) && !blank(f.lng) && !locErr;

  async function submit(e) {
    e.preventDefault();
    const r = v.validate();
    if (!r.ok || locErr) return v.message('err', locErr || 'يرجى تصحيح الحقول المحددة');
    const form = v.ref.current.elements, tr = n => form[n].value.trim();
    const body = { name: tr('name'), address: tr('address'), type: form.type.value, price: parseInt(form.price.value, 10), open: +form.open.value, close: +form.close.value,
      surface: tr('surface'), size: tr('size'), desc: tr('desc'), features: form.features.value.split(/[,،]/).map(x => x.trim()).filter(Boolean),
      bookable: form.bookable.checked, published: form.published.checked, lat: blank(f.lat) ? null : num(f.lat), lng: blank(f.lng) ? null : num(f.lng) };
    try { await onSave(body); v.message('ok', 'تم حفظ بيانات الملعب'); } catch (err) { v.serverError(err); }
  }

  return (
    <form id={formId} ref={v.ref} className="form-grid" noValidate onSubmit={submit}>
      <Field v={v} name="name" label="اسم الملعب" id={id('name')}><input id={id('name')} name="name" value={f.name} onChange={set('name')} {...v.input('name')} /></Field>
      <Field v={v} name="address" label="العنوان والموقع" id={id('address')}><input id={id('address')} name="address" value={f.address} onChange={set('address')} {...v.input('address')} /></Field>
      <div className="form-group"><label htmlFor={id('type')}>{t('نوع الملعب')}</label>
        <select id={id('type')} name="type" value={f.type} onChange={set('type')}>{TYPES.map(x => <option key={x[0]} value={x[0]}>{x[1]}</option>)}</select></div>
      <Field v={v} name="price" label={'سعر الساعة (' + CONFIG.currency + ')'} id={id('price')}><input id={id('price')} name="price" type="number" min="1" step="1" value={f.price} onChange={set('price')} {...v.input('price')} /></Field>
      <div className="form-group"><label htmlFor={id('open')}>{t('يفتح الساعة')}</label>
        <select id={id('open')} name="open" value={f.open} onChange={set('open')}><HourOptions from={0} to={23} /></select></div>
      <div className="form-group"><label htmlFor={id('close')}>{t('يغلق الساعة')}</label>
        <select id={id('close')} name="close" value={f.close} onChange={set('close')}><HourOptions from={1} to={24} /></select></div>
      <div className="form-group"><label htmlFor={id('surface')}>{t('نوع الأرض')}</label><input id={id('surface')} name="surface" value={f.surface} onChange={set('surface')} /></div>
      <div className="form-group"><label htmlFor={id('size')}>{t('المساحة')}</label><input id={id('size')} name="size" value={f.size} onChange={set('size')} placeholder={t('100 × 60 م')} /></div>
      <div className="form-group full"><label htmlFor={id('desc')}>{t('وصف الملعب')}</label><textarea id={id('desc')} name="desc" rows="3" value={f.desc} onChange={set('desc')} /></div>
      <div className="form-group full"><label htmlFor={id('features')}>{t('المميزات (افصل بينها بفاصلة)')}</label><input id={id('features')} name="features" value={f.features} onChange={set('features')} placeholder="Floodlights, Parking, Showers" /></div>
      <div className="form-group full"><label>{t('موقع الملعب على الخريطة (اختياري)')}</label>
        <div className="loc-row">
          <div><label htmlFor={id('lat')} className="hint">{t('خط العرض (Latitude)')}</label><input id={id('lat')} name="lat" dir="ltr" inputMode="decimal" placeholder="26.5569" value={f.lat} onChange={setCoord('lat')} aria-invalid={!!locErr} /></div>
          <div><label htmlFor={id('lng')} className="hint">{t('خط الطول (Longitude)')}</label><input id={id('lng')} name="lng" dir="ltr" inputMode="decimal" placeholder="31.6948" value={f.lng} onChange={setCoord('lng')} aria-invalid={!!locErr} /></div>
        </div>
        {locErr && <div className="field-error loc-err" role="alert">{t(locErr)}</div>}
        <p className="hint" style={{ marginTop: '6px' }}>{t('افتح الموقع على الخريطة، اضغط بزر الفأرة الأيمن على مكان الملعب وانسخ الإحداثيات ثم الصقها هنا (يمكن لصق الرقمين معًا). اتركهما فارغين إن لم ترد إظهار الموقع.')}</p>
        {locValid && <div className="loc-preview"><iframe className="osm-frame sm" title={t('معاينة موقع الملعب')} src={osmEmbed(num(f.lat), num(f.lng))} referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin"></iframe>
          <a className="osm-open" href={osmLink(num(f.lat), num(f.lng))} target="_blank" rel="noopener noreferrer"><i className="fa-solid fa-up-right-from-square"></i> {t('فتح في OpenStreetMap')}</a></div>}
      </div>
      <div className="full checks">
        <label><input type="checkbox" name="bookable" checked={f.bookable} onChange={set('bookable')} />{t(' متاح للحجز')}</label>
        <label><input type="checkbox" name="published" checked={f.published} onChange={set('published')} />{t(' نشر الملعب للجمهور')}</label>
      </div>
      <div className="full"><button className="btn-primary" type="submit">{t('حفظ بيانات الملعب')}</button></div>
      <FormMessage v={v} />
    </form>
  );
}
