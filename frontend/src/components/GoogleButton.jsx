/* زر «المتابعة بحساب جوجل» — يستخدم Google Identity Services (ID token) بدون أي redirect.
   يُحمَّل السكربت مرة واحدة عند ظهور الزر، ويُخفى الزر تلقائيًا لو تعذّر التحميل. */
import { useEffect, useRef, useState } from 'react';

export default function GoogleButton({ clientId, onCredential, onFail }) {
  const box = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!clientId || !box.current) return;
    let dead = false;
    const init = () => {
      if (dead || !box.current) return;
      const g = window.google && window.google.accounts && window.google.accounts.id;
      if (!g) { setFailed(true); onFail && onFail(); return; }
      try {
        g.initialize({
          client_id: clientId,
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
          callback: r => { if (r && r.credential) onCredential(r.credential); else onFail && onFail(); }
        });
        const avail = (box.current.parentElement && box.current.parentElement.clientWidth) || 320;
        const width = Math.max(200, Math.min(360, Math.floor(avail)));
        box.current.style.width = width + 'px';
        g.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'rectangular', text: 'continue_with', logo_alignment: 'center', locale: 'ar', width });
        /* لو السكربت محمّل لكن الزر لم يُرسم (شبكة/حظر)، نخفي الزر والفاصل بدل ما نسيب فراغ */
        setTimeout(() => { if (!dead && box.current && !box.current.querySelector('iframe, div[role="button"]')) { setFailed(true); onFail && onFail(); } }, 4000);
      } catch (e) { setFailed(true); onFail && onFail(); }
    };
    const tag = document.getElementById('gsi-client');
    if (tag) {
      if (window.google && window.google.accounts) init();
      else tag.addEventListener('load', init);
      return () => { dead = true; tag.removeEventListener('load', init); };
    }
    const s = document.createElement('script');
    s.id = 'gsi-client'; s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
    s.onload = init;
    s.onerror = () => { setFailed(true); onFail && onFail(); };
    document.head.appendChild(s);
    return () => { dead = true; };
  }, [clientId]);
  if (failed) return null;
  /* الحاوية بـ dir=ltr: زر جوجل الرسمي مصمم LTR، ولو وُرث RTL بيتقص النص ويركب الأيقونة على الكلام */
  return <div className="google-btn" dir="ltr"><div className="google-btn-inner" ref={box} aria-label="المتابعة بحساب جوجل" /></div>;
}
