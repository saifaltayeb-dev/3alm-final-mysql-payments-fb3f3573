/* صندوق «تحقق من رمز حجز» في لوحة صاحب الملعب: يكتب رمز التحقق (6 أحرف) أو رقم الحجز إن لم يعمل مسح الكاميرا. */
import { useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import VerifyResult from './VerifyResult';

export default function VerifyBooking() {
  const { t } = useI18n(), { api } = useStore();
  const [code, setCode] = useState(''), [res, setRes] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const k = code.trim().toUpperCase();
    if (!k) return;
    setBusy(true); setErr(''); setRes(null);
    try { setRes((await api('GET', '/api/verify/' + encodeURIComponent(k))).booking); }
    catch (e2) { setErr(e2.message); }
    setBusy(false);
  }
  return (
    <div className="panel" id="verifyBox">
      <h2>{t('تحقق من رمز حجز')}</h2>
      <p className="hint" style={{ marginBottom: '12px' }}>{t('امسح رمز QR بكاميرا الموبايل، أو اكتب رمز التحقق المكوَّن من 6 أحرف الظاهر تحت الرمز، أو رقم الحجز.')}</p>
      <form className="verify-form" onSubmit={submit}>
        <input className="pay-input" value={code} onChange={e => setCode(e.target.value)} placeholder={t('مثال: 7K3Q9M')}
          maxLength={20} dir="ltr" autoComplete="off" aria-label={t('رمز التحقق')} />
        <button className="btn-primary" type="submit" disabled={busy || !code.trim()}>{busy ? t('جاري التحقق...') : t('تحقق')}</button>
      </form>
      {err && <div className="field-error" role="alert" style={{ marginTop: '10px' }}>{t(err)}</div>}
      {res && <div className="verify-out"><VerifyResult booking={res} /></div>}
    </div>
  );
}
