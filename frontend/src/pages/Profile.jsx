import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R, sameAs } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import TrustMeter from '../components/TrustMeter';

const INFO = { name: [R.required, R.min(3)], phone: [R.required, R.phone] };
const PW = { old: [R.required], password: [R.required, R.password], confirm: [R.required, sameAs('password')] };

export default function Profile() {
  const { t } = useI18n();
  const store = useStore();
  const u = store.me, n = store.mine;
  const info = useValidation(INFO), pw = useValidation(PW);
  const timer = useRef();
  const [sp] = useSearchParams();
  const [resend, setResend] = useState({ busy: false, note: '' });
  const [verifiedNow] = useState(sp.get('verified') === '1');
  useEffect(() => () => clearTimeout(timer.current), []);
  async function sendVerify() {
    setResend({ busy: true, note: '' });
    try {
      const r = await store.resendVerification();
      setResend({ busy: false, note: r.verified ? 'بريدك مؤكد بالفعل.' : 'تم إرسال رسالة تأكيد جديدة إلى بريدك.' });
      store.refresh();
    } catch (e) { setResend({ busy: false, note: e.message }); }
  }

  async function saveInfo(e) {
    e.preventDefault();
    const r = info.validate();
    if (!r.ok) return info.message('err', 'يرجى تصحيح الحقول المحددة');
    try {
      await store.updateUser({ name: r.data.name.trim(), phone: r.data.phone.trim() });
      info.message('ok', 'تم حفظ التغييرات');
      timer.current = setTimeout(info.clearMessage, 600);   // الأصل كان يعيد تحميل الصفحة؛ هنا يتحدث الاسم في الشريط الجانبي تلقائيًا
    } catch (err) { info.serverError(err); }
  }
  async function savePw(e) {
    e.preventDefault();
    const r = pw.validate();
    if (!r.ok) return pw.message('err', 'يرجى تصحيح الحقول المحددة');
    try { await store.changePassword(r.data.old, r.data.password); pw.ref.current.reset(); pw.clearValid(); pw.message('ok', 'تم تحديث كلمة المرور'); } catch (err) { pw.serverError(err); }
  }
  const logout = async () => { await store.logout(); window.location.assign('/login'); };

  return (
    <div className="page-wrap mid">
      <p className="section-label">Account</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '20px' }}>{t('حسابي')}</h1>
      {verifiedNow && <div className="form-msg show ok" role="status" style={{ marginBottom: '16px' }}>{t('تم تأكيد بريدك الإلكتروني بنجاح.')}</div>}
      {u.emailVerified === false && <div className="panel verify-banner" id="verifyBanner">
        <div>
          <strong>{t('بريدك الإلكتروني غير مؤكد')}</strong>
          <p className="hint" style={{ marginTop: '6px' }}>{t('بعتنالك رسالة تأكيد على بريدك. التأكيد مش شرط للحجز، لكنه بيخليك تستعيد كلمة المرور لو نسيتها، وتستقبل رسائل الحجز.')}</p>
          {resend.note && <p className="hint" style={{ marginTop: '6px' }}>{t(resend.note)}</p>}
        </div>
        <button type="button" className="btn-secondary btn-small" id="resendVerify" disabled={resend.busy} onClick={sendVerify}>{t('إعادة إرسال رسالة التأكيد')}</button>
      </div>}
      {u.role === 'user' && <div className="panel trust-panel"><h2>{t('نقاط الثقة')}</h2>
        <TrustMeter trust={u.trust} />
        <p className="hint" style={{ marginTop: '14px' }}>{t('تبدأ من 50 نقطة وتصل إلى 100. تزيد 6 نقاط لكل حجز مؤكد، و10 نقاط إذا أكّده صاحب الملعب بعد استلام الدفع، و4 نقاط إضافية لكل حجز انتهى موعده ولم تلغِه. تنقص 8 نقاط إذا ألغيت حجزًا مؤكدًا. الحجز بانتظار الدفع لا يُحسب، وإلغاء صاحب الملعب لا ينقص نقاطك.')}</p>
        <p className="hint" style={{ marginTop: '8px' }}>{t('نقاطك تظهر لصاحب الملعب بجانب اسمك في حجوزاته، فتساعده على الثقة في الحجز.')}</p>
      </div>}
      <div className="panel"><h2>{t('البيانات الشخصية')}</h2>
        <form id="profileForm" ref={info.ref} className="form-grid" noValidate onSubmit={saveInfo}>
          <Field v={info} name="name" label="الاسم" id="pname"><input id="pname" name="name" defaultValue={u.name} {...info.input('name')} /></Field>
          <Field v={info} name="phone" label="رقم الموبايل" id="pphone"><input id="pphone" name="phone" dir="ltr" defaultValue={u.phone} {...info.input('phone')} /></Field>
          <div className="form-group full"><label htmlFor="pmail">{t('البريد الإلكتروني')}</label><input id="pmail" disabled dir="ltr" value={u.email} readOnly /></div>
          <div className="full"><button className="btn-primary" type="submit">{t('حفظ التغييرات')}</button></div>
          <FormMessage v={info} />
        </form></div>
      <div className="panel"><h2>{t('تغيير كلمة المرور')}</h2>
        <form id="pwForm" ref={pw.ref} className="form-grid" noValidate onSubmit={savePw}>
          <Field v={pw} name="old" label="كلمة المرور الحالية" id="oldpw" full><input id="oldpw" name="old" type="password" dir="ltr" autoComplete="current-password" {...pw.input('old')} /></Field>
          <Field v={pw} name="password" label="كلمة المرور الجديدة" id="newpw"><input id="newpw" name="password" type="password" dir="ltr" autoComplete="new-password" {...pw.input('password')} /></Field>
          <Field v={pw} name="confirm" label="تأكيد الجديدة" id="newpw2"><input id="newpw2" name="confirm" type="password" dir="ltr" autoComplete="new-password" {...pw.input('confirm')} /></Field>
          <div className="full"><button className="btn-primary" type="submit">{t('تحديث كلمة المرور')}</button></div>
          <FormMessage v={pw} />
        </form></div>
      <div className="panel"><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <span id="profileStats" className="hint">{t('عدد حجوزاتك: ' + n.length + ' — المؤكدة: ' + n.filter(b => b.status === 'confirmed').length)}</span>
        <button className="btn-danger" id="logoutBtn" type="button" onClick={logout}>{t('تسجيل الخروج')}</button></div></div>
    </div>
  );
}
