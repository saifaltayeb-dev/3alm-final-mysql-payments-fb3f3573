/* نسخة React من Validate في public/js/validators.js: رسائل بجانب كل حقل + رسالة عامة للنجاح أو الخطأ.
   الحقول غير مُتحكَّم بها (تُقرأ من form.elements) تمامًا كما في الأصل. القواعد: دالة ترجع نص الخطأ أو '' وتستقبل (value, formData). */
import { useCallback, useRef, useState } from 'react';

export const R = {
  required: v => (v || '').trim() ? '' : 'هذا الحقل مطلوب',
  email: v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((v || '').trim()) ? '' : 'صيغة البريد الإلكتروني غير صحيحة',
  // رقم مصري: 01x ثم 8 أرقام، مع إمكانية +20
  phone: v => /^(\+?20|0)?1[0125]\d{8}$/.test((v || '').replace(/[\s-]/g, '')) ? '' : 'أدخل رقم موبايل مصري صحيح (مثال: 01012345678)',
  // متطلبات: 8 أحرف على الأقل، حرف كبير وصغير ورقم
  password: v => (v || '').length >= 8 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v) ? '' : 'كلمة المرور 8 أحرف على الأقل وتحتوي على حرف كبير وحرف صغير ورقم',
  min: n => v => (v || '').trim().length >= n ? '' : 'يجب ألا يقل عن ' + n + ' أحرف'
};
export const sameAs = field => (v, d) => v === d[field] ? '' : 'كلمتا المرور غير متطابقتين';

/* live=true: تُحجز مساحة رسالة الخطأ مسبقًا ويُتحقق عند مغادرة الحقل (blur) — مثل Validate.live */
export function useValidation(rules, live = false) {
  const ref = useRef(null);
  const rulesRef = useRef(rules); rulesRef.current = rules;
  const [st, setSt] = useState({});     // name -> { msg, valid }
  const [msg, setMsg] = useState(null); // { type: 'ok' | 'err', text }
  const el = name => (ref.current ? ref.current.elements[name] : null);

  const setError = useCallback((name, m) => {
    const i = el(name);
    setSt(s => ({ ...s, [name]: { msg: m, valid: !m && !!(i && i.value) } }));
  }, []);

  const validate = useCallback(() => {
    const rl = rulesRef.current, data = {}, next = {}; let first = null;
    Object.keys(rl).forEach(n => { const i = el(n); if (i) data[n] = i.value; });
    Object.keys(rl).forEach(n => {
      const i = el(n); if (!i) return;
      let m = ''; for (const fn of rl[n]) { m = fn(i.value, data); if (m) break; }
      next[n] = { msg: m, valid: !m && !!i.value };
      if (m && !first) first = i;
    });
    setSt(s => ({ ...s, ...next }));
    if (first) first.focus();
    return { ok: !first, data };
  }, []);

  const input = name => {
    const p = {};
    if (st[name]) p['aria-invalid'] = st[name].msg ? 'true' : 'false';
    if (live) p.onBlur = () => {
      const rl = rulesRef.current, i = el(name); if (!i || !rl[name]) return;
      const data = {}; Object.keys(rl).forEach(n => { const x = el(n); if (x) data[n] = x.value; });
      let m = ''; for (const fn of rl[name]) { m = fn(i.value, data); if (m) break; }
      setError(name, m);
    };
    return p;
  };
  const cls = name => (st[name] ? (st[name].msg ? ' invalid' : st[name].valid ? ' valid' : '') : '');
  const message = useCallback((type, text) => setMsg({ type, text }), []);
  const clearMessage = useCallback(() => setMsg(null), []);
  // يعرض خطأ الخادم بجانب الحقل المعني (إن وُجد) وكرسالة عامة
  const serverError = useCallback(e => {
    const has = e.field && el(e.field);
    if (has) setError(e.field, e.message);
    setMsg({ type: 'err', text: has ? 'يرجى تصحيح الحقول المحددة' : e.message });
  }, [setError]);
  const clearValid = useCallback(() => setSt(s => { const o = {}; Object.keys(s).forEach(k => { o[k] = { ...s[k], valid: false }; }); return o; }), []);

  return { ref, st, live, msg, input, cls, validate, setError, message, clearMessage, serverError, clearValid };
}
