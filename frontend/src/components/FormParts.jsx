import { useI18n } from '../context/I18nContext';

/* مجموعة حقل: label + عنصر الإدخال + مساحة رسالة الخطأ (نفس بنية .form-group الأصلية) */
export function Field({ v, name, label, id, full, children }) {
  const { t } = useI18n();
  const s = v.st[name];
  return (
    <div className={'form-group' + (full ? ' full' : '') + v.cls(name)}>
      {label != null && <label htmlFor={id}>{t(label)}</label>}
      {children}
      {(v.live || s) && <div className="field-error" role="alert">{s && s.msg ? t(s.msg) : ''}</div>}
    </div>
  );
}

export function FormMessage({ v }) {
  const { t } = useI18n();
  return v.msg ? <div className={'form-msg show ' + v.msg.type} role="status">{t(v.msg.text)}</div> : null;
}

export function EmptyState({ msg, children }) {
  const { t } = useI18n();
  return <div className="empty-state"><i className="fa-regular fa-face-frown"></i><p>{t(msg)}</p>{children}</div>;
}
