/* نوافذ التأكيد والتنبيه والكتابة — بديل window.alert / confirm / prompt بتصميم الموقع نفسه.
   الاستخدام: const { alert, confirm, prompt } = useDialog();
     await alert('تم الحفظ');                                  // رسالة بزر «حسنًا»
     if (!(await confirm('حذف الصورة؟', { tone: 'danger' }))) return;   // «تأكيد» / «إلغاء»
     const reason = await prompt('سبب الإلغاء', { maxLength: 200 });     // نص أو null عند الإلغاء
   Enter = تأكيد، Escape = إلغاء، والتركيز يبدأ على الزر الأساسي (أو حقل الكتابة في prompt). */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from './I18nContext';

const Ctx = createContext(null);

export function DialogProvider({ children }) {
  const { t } = useI18n();
  const [dlg, setDlg] = useState(null);
  const [value, setValue] = useState('');
  const resolver = useRef(null), okRef = useRef(null), inputRef = useRef(null);

  const open = useCallback(opts => new Promise(resolve => {
    resolver.current = resolve;
    setValue(opts.defaultValue || '');
    setDlg(opts);
  }), []);

  const close = useCallback(result => {
    const r = resolver.current;
    resolver.current = null;
    setDlg(null);
    if (r) r(result);
  }, []);

  const api = useMemo(() => ({
    alert: (message, o) => open(Object.assign({ kind: 'alert', message }, o)),
    confirm: (message, o) => open(Object.assign({ kind: 'confirm', message }, o)),
    prompt: (message, o) => open(Object.assign({ kind: 'prompt', message }, o))
  }), [open]);

  /* التركيز يبدأ على الزر الأساسي (أو حقل الكتابة) بعد ظهور النافذة */
  useEffect(() => {
    if (!dlg) return;
    const id = setTimeout(() => {
      if (dlg.kind === 'prompt' && inputRef.current) { inputRef.current.focus(); inputRef.current.select(); }
      else if (okRef.current) okRef.current.focus();
    }, 40);
    return () => clearTimeout(id);
  }, [dlg]);

  /* Enter يؤكد وEscape يلغي */
  useEffect(() => {
    if (!dlg) return;
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(dlg.kind === 'prompt' ? null : false); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault(); e.stopPropagation();
        close(dlg.kind === 'prompt' ? value : true);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [dlg, value, close]);

  const cancel = () => close(dlg && dlg.kind === 'prompt' ? null : false);
  const accept = () => close(dlg && dlg.kind === 'prompt' ? value : true);
  const danger = dlg && dlg.tone === 'danger';
  const title = dlg && (dlg.title || (dlg.kind === 'alert' ? 'تنبيه' : danger ? 'تأكيد الحذف' : 'تأكيد'));

  return (
    <Ctx.Provider value={api}>
      {children}
      {dlg && (
        <div className="modal-overlay open dlg-overlay" onMouseDown={e => { if (e.target === e.currentTarget) cancel(); }}>
          <div className={'modal dlg' + (danger ? ' dlg-danger' : '')} role="dialog" aria-modal="true" aria-labelledby="dlgTitle" aria-describedby="dlgMsg">
            <h3 id="dlgTitle">{t(title)}</h3>
            <p className="dlg-msg" id="dlgMsg">{t(dlg.message)}</p>
            {dlg.kind === 'prompt' && (
              <input ref={inputRef} className="dlg-input" value={value} onChange={e => setValue(e.target.value)}
                placeholder={dlg.placeholder ? t(dlg.placeholder) : ''} maxLength={dlg.maxLength || 200} dir="auto" aria-label={t(title)} />
            )}
            <div className="modal-actions">
              {dlg.kind !== 'alert' && <button type="button" className="btn-cancel" onClick={cancel}>{t(dlg.cancelLabel || 'إلغاء')}</button>}
              <button type="button" ref={okRef} className={'btn-confirm' + (danger ? ' danger' : '')} onClick={accept}>
                {t(dlg.okLabel || (dlg.kind === 'alert' ? 'حسنًا' : 'تأكيد'))}
              </button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

export const useDialog = () => useContext(Ctx);
