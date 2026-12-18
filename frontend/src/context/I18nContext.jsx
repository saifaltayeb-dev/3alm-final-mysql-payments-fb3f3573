import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { translate } from '../i18n/translate';
import { hourLabel, locOf, dateLabel, dateTimeLabel } from '../utils/format';

const Ctx = createContext(null);
const readLang = () => (localStorage.getItem('3alm_lang') === 'en' ? 'en' : 'ar');

export function applyDir(lang) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(readLang);
  useLayoutEffect(() => applyDir(lang), [lang]);
  const setLang = useCallback(l => { localStorage.setItem('3alm_lang', l); setLangState(l); }, []);
  const value = useMemo(() => {
    const EN = lang === 'en';
    return {
      lang, EN, setLang,
      t: s => (EN ? translate(s) : s),                 // العربية هي المصدر؛ الإنجليزية بالترجمة وقت العرض
      hourLabel: h => hourLabel(h, EN),
      loc: s => locOf(s, EN),
      dateLabel: d => dateLabel(d, EN),
      dateTime: x => dateTimeLabel(x, EN)
    };
  }, [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
