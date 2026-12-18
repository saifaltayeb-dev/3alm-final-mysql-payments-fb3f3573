import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R, sameAs } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import { safeNext } from '../utils/format';

/* التحقق من كود التفعيل يتم على الخادم فقط؛ هنا فحص شكلي للتسهيل */
const RULES = { name: [R.required, R.min(3)], phone: [R.required, R.phone], email: [R.required, R.email], password: [R.required, R.password],
  confirm: [R.required, sameAs('password')], stadiumName: [R.required, R.min(3)], address: [R.required, R.min(3)], code: [R.required] };

export default function OwnerRegister() {
  const { t } = useI18n();
  const { me, ownerRegister } = useStore();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const v = useValidation(RULES, true);
  const [busy, setBusy] = useState(false);
  const [initialMe] = useState(me);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (initialMe) return <Navigate replace to={initialMe.role === 'owner' ? '/owner-dashboard' : '/'} />;

  async function submit(e) {
    e.preventDefault();
    const r = v.validate();
    if (!r.ok) { v.message('err', 'يرجى تصحيح الحقول المحددة'); return; }
    const d = r.data;
    setBusy(true);
    try {
      await ownerRegister({ name: d.name.trim(), phone: d.phone.trim(), email: d.email.trim(), password: d.password, stadiumName: d.stadiumName.trim(), address: d.address.trim(), code: d.code.trim() });
      v.message('ok', 'تم إنشاء حساب صاحب الملعب بنجاح، جارٍ التحويل...');
      timer.current = setTimeout(() => navigate(safeNext(sp.get('next')) || '/owner-dashboard'), 700);
    } catch (err) { v.serverError(err); setBusy(false); }
  }

  return (
    <div className="page-wrap mid">
      <div className="panel">
        <p className="section-label">Stadium Owners</p><h1 className="section-title" style={{ marginBottom: '10px' }}>{t('تسجيل صاحب ملعب')}</h1>
        <p className="hint" style={{ marginBottom: '20px' }}>{t('التسجيل متاح فقط لأصحاب الملاعب الحاصلين على كود تفعيل من إدارة المنصة. ليس لديك كود؟ ')}<Link to="/contact" style={{ color: 'var(--green)' }}>{t('تواصل معنا')}</Link>{t(' وسنراجع بياناتك ونرسل لك الكود.')}</p>
        <form id="ownerRegForm" ref={v.ref} className="form-grid" noValidate autoComplete="off" onSubmit={submit}>
          <Field v={v} name="name" label="الاسم الكامل لصاحب الملعب" id="oname"><input id="oname" name="name" autoComplete="name" {...v.input('name')} /></Field>
          <Field v={v} name="phone" label="رقم الهاتف" id="ophone"><input id="ophone" name="phone" type="tel" dir="ltr" placeholder="01012345678" {...v.input('phone')} /></Field>
          <Field v={v} name="email" label="البريد الإلكتروني" id="oemail" full><input id="oemail" name="email" type="email" dir="ltr" placeholder="name@example.com" {...v.input('email')} /></Field>
          <Field v={v} name="password" label="كلمة المرور" id="opass"><input id="opass" name="password" type="password" dir="ltr" autoComplete="new-password" {...v.input('password')} /><span className="hint">{t('8 أحرف على الأقل، وبها حرف كبير وحرف صغير ورقم.')}</span></Field>
          <Field v={v} name="confirm" label="تأكيد كلمة المرور" id="opass2"><input id="opass2" name="confirm" type="password" dir="ltr" autoComplete="new-password" {...v.input('confirm')} /></Field>
          <Field v={v} name="stadiumName" label="اسم الملعب" id="ostadium"><input id="ostadium" name="stadiumName" {...v.input('stadiumName')} /></Field>
          <Field v={v} name="address" label="عنوان الملعب وموقعه" id="oaddr"><input id="oaddr" name="address" placeholder={t('سوهاج، شارع ...')} {...v.input('address')} /></Field>
          <Field v={v} name="code" label="كود تفعيل صاحب الملعب (Owner Activation Code)" id="ocode" full><input id="ocode" name="code" dir="ltr" className="code-input" placeholder="OWN-XXXX-XXXX-XXXX" spellCheck="false" autoCapitalize="characters" {...v.input('code')} /></Field>
          <div className="full"><button className="btn-primary btn-block" type="submit" disabled={busy}>{t('إنشاء حساب')}</button></div>
          <p className="form-foot full">{t('لديك حساب بالفعل؟ ')}<Link to="/owner-login">{t('دخول أصحاب الملاعب')}</Link></p>
          <FormMessage v={v} />
        </form>
      </div>
    </div>
  );
}
