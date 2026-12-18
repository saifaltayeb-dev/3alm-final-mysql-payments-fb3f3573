/* صفحة طلب استرداد لحجز مدفوع. الشروط تُفحص على الخادم؛ الصفحة تعرض الخطأ كما هو.
   لا يُسترد أي مبلغ تلقائيًا: الطلب يُراجع من الإدارة، والتنفيذ عبر بوابة الدفع أو بتحويل يُسجَّل بمرجعه. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { BookingSummary, PayState, useAuthRedirect, useDetail } from '../components/PaymentParts';

export default function RefundRequest() {
  const { bookingId } = useParams();
  const redirect = useAuthRedirect();
  const { t } = useI18n(), nav = useNavigate(), { toast } = useUI();
  const { loading, error, status, data } = useDetail('/api/payments/booking/' + encodeURIComponent(bookingId));
  const [reasons, setReasons] = useState([]), [code, setCode] = useState('changed_plan'), [text, setText] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const loadReasons = useCallback(async () => { try { setReasons((await api('GET', '/api/refunds/mine')).reasons || []); } catch (e) { /* تُعرض القائمة الافتراضية */ } }, []);
  useEffect(() => { loadReasons(); }, [loadReasons]);
  if (redirect) return redirect;
  if (loading || error || !data) return <div className="page-wrap mid"><PayState loading={loading} error={error} status={status} /></div>;
  const paid = (data.payment && data.payment.status === 'paid') || (data.manual && data.manual.status === 'paid');
  if (!paid) return (
    <div className="page-wrap narrow"><div className="panel pay-center">
      <div className="big pay-ico bad"><i className="fa-solid fa-circle-info"></i></div>
      <h2>{t('لا يوجد دفع مسجّل لهذا الحجز')}</h2>
      <p className="hint">{t('لا يوجد مبلغ محصّل لهذا الحجز، فلا شيء لاسترداده. الدفع التجريبي لا يُخصم منه أي مبلغ.')}</p>
      <div className="pay-actions"><Link className="btn-secondary" to="/payments">{t('سجل المدفوعات')}</Link></div>
    </div></div>
  );
  const submit = async e => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setErr('');
    try {
      await api('POST', '/api/refunds', { bookingId, reasonCode: code, reasonText: text.trim() });
      toast('تم إرسال طلب الاسترداد وسيُراجع من الإدارة');
      nav('/refunds');
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };
  return (
    <div className="page-wrap mid">
      <p className="section-label">Refund</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '16px' }}>{t('طلب استرداد')}</h1>
      <div className="book-layout pay-layout">
        <BookingSummary d={data} />
        <aside className="panel summary pay-aside">
          <h3>{t('سبب الاسترداد')}</h3>
          <form onSubmit={submit} noValidate>
            <label className="pay-label" htmlFor="reason">{t('اختر السبب')}</label>
            <select id="reason" className="pay-input" value={code} onChange={e => setCode(e.target.value)}>
              {(reasons.length ? reasons : [{ code: 'changed_plan', label: 'تغيير الموعد أو الملعب' }, { code: 'weather', label: 'سوء الأحوال الجوية' }, { code: 'other', label: 'سبب آخر' }])
                .map(r => <option key={r.code} value={r.code}>{t(r.label)}</option>)}
            </select>
            <label className="pay-label" htmlFor="note">{t(code === 'other' ? 'اكتب السبب (مطلوب)' : 'تفاصيل إضافية (اختياري)')}</label>
            <textarea id="note" className="pay-input" rows="3" maxLength="300" value={text} onChange={e => setText(e.target.value)} />
            {err && <div className="field-error pay-error" role="alert">{t(err)}</div>}
            <button className="btn-primary btn-block pay-btn" type="submit" disabled={busy} aria-busy={busy}>{busy ? t('جاري الإرسال...') : t('إرسال طلب الاسترداد')}</button>
          </form>
          <p className="hint pay-secure"><i className="fa-solid fa-shield-halved"></i> {t('يُراجع الطلب من الإدارة. لا يُعاد المبلغ إلا بعد الموافقة وتأكيد بوابة الدفع (أو تسجيل تحويل يدوي بمرجعه).')}</p>
          <Link className="btn-secondary btn-block" to="/refunds">{t('طلبات الاسترداد')}</Link>
        </aside>
      </div>
    </div>
  );
}
