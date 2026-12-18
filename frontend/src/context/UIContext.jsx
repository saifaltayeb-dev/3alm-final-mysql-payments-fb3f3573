/* حالة الواجهة المشتركة: التوست، الثيم (نهاري/ليلي)، ونافذة تفاصيل الملعب (كانت في public/js/ui.js). */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

const Ctx = createContext(null);
const readLight = () => localStorage.getItem('3alm_theme') === 'light';

export function applyTheme(light) { document.body.classList.toggle('light-mode', light); }

export function UIProvider({ children }) {
  const [toastS, setToast] = useState({ msg: '', show: false });
  const timer = useRef();
  const toast = useCallback(msg => {
    setToast({ msg, show: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(s => ({ ...s, show: false })), 2800);
  }, []);

  const [light, setLight] = useState(readLight);
  useLayoutEffect(() => applyTheme(light), [light]);
  const toggleTheme = useCallback(() => setLight(v => { const n = !v; localStorage.setItem('3alm_theme', n ? 'light' : 'dark'); return n; }), []);

  const [details, setDetails] = useState({ id: null, open: false });
  const openDetails = useCallback(id => setDetails({ id, open: true }), []);
  const closeDetails = useCallback(() => setDetails(d => ({ ...d, open: false })), []);

  const value = useMemo(() => ({ toast, toastS, light, toggleTheme, details, openDetails, closeDetails }),
    [toast, toastS, light, toggleTheme, details, openDetails, closeDetails]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useUI = () => useContext(Ctx);
