/* وسوم الصفحة (العنوان والوصف والرابط الأساسي ووسوم المشاركة) — تتغير مع كل صفحة داخل التطبيق. */
import { useEffect } from 'react';

const BASE = (typeof window !== 'undefined' && window.__APP_URL__) || (typeof window !== 'undefined' ? window.location.origin : '');

function setTag(sel, attrs) {
  let el = document.head.querySelector(sel);
  if (!el) { el = document.createElement(attrs.tag || 'meta'); document.head.appendChild(el); }
  Object.keys(attrs).forEach(k => { if (k !== 'tag') el.setAttribute(k, attrs[k]); });
}

export default function Seo({ title, description, canonical, image, robots, jsonld }) {
  useEffect(() => {
    const full = title || document.title;
    document.title = full;
    const url = BASE + (canonical || (typeof window !== 'undefined' ? window.location.pathname : '/'));
    if (description) setTag('meta[name="description"]', { name: 'description', content: description });
    setTag('link[rel="canonical"]', { tag: 'link', rel: 'canonical', href: url });
    setTag('meta[property="og:title"]', { property: 'og:title', content: full });
    if (description) setTag('meta[property="og:description"]', { property: 'og:description', content: description });
    setTag('meta[property="og:url"]', { property: 'og:url', content: url });
    setTag('meta[property="og:type"]', { property: 'og:type', content: 'website' });
    if (image) setTag('meta[property="og:image"]', { property: 'og:image', content: image.startsWith('http') ? image : BASE + image });
    setTag('meta[name="twitter:card"]', { name: 'twitter:card', content: 'summary_large_image' });
    setTag('meta[name="twitter:title"]', { name: 'twitter:title', content: full });
    if (description) setTag('meta[name="twitter:description"]', { name: 'twitter:description', content: description });
    setTag('meta[name="robots"]', { name: 'robots', content: robots || 'index,follow' });
    let ld = document.getElementById('page-jsonld');
    if (jsonld) {
      if (!ld) { ld = document.createElement('script'); ld.id = 'page-jsonld'; ld.type = 'application/ld+json'; document.head.appendChild(ld); }
      ld.textContent = JSON.stringify(jsonld);
    } else if (ld) ld.remove();
  }, [title, description, canonical, image, robots]);
  return null;
}
