import { CONFIG } from '../config';

export const pad = n => String(n).padStart(2, '0');
export const dateStr = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const startOf = b => new Date(b.date + 'T' + pad(b.hour) + ':00:00');
export const money = n => n + ' ' + CONFIG.currency;

/* ما يعتمد على اللغة يأخذ EN كمعامل (انظر I18nContext) */
export const hourLabel = (h, EN) => { const hh = h % 24; const p = hh >= 12 ? (EN ? 'PM' : 'م') : (EN ? 'AM' : 'ص'); return (hh % 12 || 12) + ':00 ' + p; };
export const locOf = (s, EN) => (EN || !s.locationAr) ? s.location : s.locationAr;
export const dateLabel = (d, EN) => new Date(d + 'T00:00:00').toLocaleDateString(EN ? 'en-GB' : 'ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const dateTimeLabel = (t, EN) => t ? new Date(t).toLocaleString(EN ? 'en-GB' : 'ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

/* بحث بالاسم أو الموقع (+ نوع) — نفس التطبيع الأصلي */
export const norm = s => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
export function searchStadiums(list, q, type) {
  const n = norm(q);
  return list.filter(s => (!type || type === 'all' || s.type === type) &&
    (!n || norm(s.name + ' ' + s.location + ' ' + (s.locationAr || '') + ' ' + s.typeLabel).includes(n)));
}

/* مسارات الصور من الخادم نسبية ('images/..' أو 'uploads/..') — نجعلها مطلقة من جذر الموقع */
export const imgUrl = p => (!p || /^(https?:|data:|\/)/.test(p)) ? p : '/' + p;

/* وجهة ?next= : مسار داخلي فقط (يمنع إعادة التوجيه لموقع خارجي) */
export const safeNext = n => (typeof n === 'string' && /^\/(?![\/\\])[\w\-./?=&%]*$/.test(n)) ? n : null;
