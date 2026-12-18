import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';

/* أرقام استلام الدفع لهذا الملعب: InstaPay وفودافون كاش. كل وسيلة تُفعَّل أو تُوقف وحدها. إيقاف الوسيلتين يعيد الحجز المباشر (الدفع في الملعب). */
export default function PaySettings({ s, base, onSaved }) {
  const { t } = useI18n(), { toast } = useUI();
  const ps = s.paySettings, init = () => ({ ip: ps.instapay.number, ipOn: ps.instapay.on, vf: ps.vodafone.number, vfOn: ps.vodafone.on, pm: ps.paymob.on });
  const [f, setF] = useState(init), [err, setErr] = useState({}), [busy, setBusy] = useState(false);
  useEffect(() => { setF(init()); setErr({}); }, [s.id, s.paySettings]); // eslint-disable-line
  async function save(e) {
    e.preventDefault(); if (busy) return; setBusy(true); setErr({});
    try { const r = await api('PUT', base, { instapay: { number: f.ip, on: f.ipOn }, vodafone: { number: f.vf, on: f.vfOn }, paymob: { on: f.pm } }); onSaved(r.stadium); toast('تم حفظ إعدادات الدفع'); }
    catch (x) { setErr({ [x.field || 'all']: x.message }); }
    setBusy(false);
  }
  const any = f.ipOn || f.vfOn || (f.pm && ps.paymob.available);
  return (
    <form onSubmit={save} noValidate>
      <h2>{t('إعدادات الدفع')}</h2>
      <p className="hint" style={{ marginBottom: '14px' }}>{t(any ? 'اللاعب سيدفع بالتحويل على أرقامك قبل تأكيد الحجز، وأنت من يؤكد الاستلام.' : 'الدفع غير مفعّل: الحجز يُؤكَّد فورًا ويدفع اللاعب في الملعب. فعّل وسيلة واحدة على الأقل لطلب التحويل المسبق.')}</p>
      <div className="payset-grid">
        <div className="payset-card"><h4><i className="fa-solid fa-bolt"></i> InstaPay</h4>
          <div className="form-group"><label htmlFor="ipNum">{t('رقم الموبايل أو عنوان InstaPay')}</label><input id="ipNum" dir="ltr" maxLength={40} value={f.ip} onChange={e => setF({ ...f, ip: e.target.value })} placeholder="01XXXXXXXXX أو name@instapay" /></div>
          {err.instapay && <div className="field-error" role="alert">{t(err.instapay)}</div>}
          <label className="payset-on"><input type="checkbox" checked={f.ipOn} onChange={e => setF({ ...f, ipOn: e.target.checked })} /> {t('تفعيل InstaPay لهذا الملعب')}</label></div>
        <div className="payset-card"><h4><i className="fa-solid fa-mobile-screen-button"></i> {t('محفظة موبايل (كاش)')}</h4>
          <div className="form-group"><label htmlFor="vfNum">{t('رقم المحفظة: يقبل أي رقم مصري (فودافون / اتصالات / أورنج / WE)')}</label><input id="vfNum" dir="ltr" maxLength={16} value={f.vf} onChange={e => setF({ ...f, vf: e.target.value })} placeholder="01XXXXXXXXX" /></div>
          {err.vodafone && <div className="field-error" role="alert">{t(err.vodafone)}</div>}
          <label className="payset-on"><input type="checkbox" checked={f.vfOn} onChange={e => setF({ ...f, vfOn: e.target.checked })} /> {t('تفعيل المحفظة لهذا الملعب')}</label></div>
      </div>
      <div className="payset-card" style={{ marginTop: '16px' }}><h4><i className="fa-regular fa-credit-card"></i> {t('بطاقة / محفظة (Paymob)')}</h4>
        {ps.paymob.available
          ? <label className="payset-on"><input type="checkbox" checked={f.pm} onChange={e => setF({ ...f, pm: e.target.checked })} /> {t('تفعيل الدفع بالبطاقة (Paymob) لهذا الملعب')}</label>
          : <p className="hint">{t('الدفع بالبطاقة غير مفعّل على الخادم (PAYMENTS_ENABLED). يفعّله مدير المنصة من إعدادات الاستضافة.')}</p>}
      </div>
      {err.all && <div className="field-error" role="alert">{t(err.all)}</div>}
      <button className="btn-primary" type="submit" disabled={busy} style={{ marginTop: '14px' }}>{t('حفظ إعدادات الدفع')}</button>
    </form>
  );
}
