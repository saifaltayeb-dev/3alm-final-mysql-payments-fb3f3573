/* نفس دالة tr الأصلية في public/js/i18n.js، لكنها تُستدعى وقت العرض بدل مراقب DOM (MutationObserver)
   لأن React يملك الـ DOM. العربية هي لغة المصدر؛ في الوضع الإنجليزي تُترجم كل عقدة نصية على حدة كما في الأصل. */
import { D as BASE, EXTRA, PAT } from './dictionary.js';
import { FINANCE } from './finance-dictionary.js';
const D = { ...BASE, ...EXTRA, ...FINANCE };

const AR = /[\u0600-\u06FF]/;
const L = '\\u0621-\\u064A\\u064B-\\u0652';
const PH = Object.keys(D).sort((a, b) => b.length - a.length)
  .map(k => [new RegExp('(?<![' + L + '])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![' + L + '])', 'g'), D[k]]);

export function translate(s) {
  if (typeof s !== 'string' || !AR.test(s)) return s;
  const t = s.trim(); if (D[t]) return s.replace(t, D[t]);
  let o = s;
  PAT.forEach(p => { o = o.replace(p[0], p[1]); });
  PH.forEach(p => { o = o.replace(p[0], p[1]); });
  return o;
}
