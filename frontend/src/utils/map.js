/* خرائط بدون مكتبة وبدون مفتاح API: روابط OpenStreetMap العادية + iframe التضمين الرسمي. */
export const hasCoords = s => !!s && typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng);
export const osmLink = (lat, lng) => 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=15/' + lat + '/' + lng;
export function osmEmbed(lat, lng, d = 0.006) {
  const f = n => +n.toFixed(6);
  return 'https://www.openstreetmap.org/export/embed.html?bbox=' + [f(lng - d), f(lat - d), f(lng + d), f(lat + d)].join('%2C') + '&layer=mapnik&marker=' + lat + '%2C' + lng;
}
/* قبول رقم من نص حر؛ null إن لم يكن رقمًا صالحًا */
export const num = v => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; const x = String(v == null ? '' : v).trim(); return x !== '' && Number.isFinite(+x) ? +x : null; };
export const latOk = v => { const n = num(v); return n !== null && n >= -90 && n <= 90; };
export const lngOk = v => { const n = num(v); return n !== null && n >= -180 && n <= 180; };
