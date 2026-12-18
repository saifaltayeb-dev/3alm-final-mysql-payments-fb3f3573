/* مكوّنات مشتركة لصفحات الدفع: ملخص الحجز، شارة حالة الدفع، العدّاد، وجلب الحالة المتحقَّق منها من الخادم.
   كل ما يُعرض هنا مصدره الخادم (/api/payments/...)؛ لا نثق بأي معاملات في عنوان الصفحة. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { imgUrl, money } from '../utils/format';

const PAY_LABEL = { awaiting: 'بانتظار التحويل', submitted: 'بانتظار تأكيد المالك', rejected: 'مرفوض', pending: 'بانتظار الدفع', paid: 'مدفوع', failed: 'فشل الدفع', cancelled: 'ملغي', expired: 'انتهت المهلة', refunded: 'مسترد' };
export function PayBadge({ status }) {
  const { t } = useI18n();
  return <span className={'status pay-' + (status || 'pending')}>{t(PAY_LABEL[status] || PAY_LABEL.pending)}</span>;
}

export const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
export function useCountdown(seconds, onDone) {
  const end = useRef(0), cb = useRef(onDone), [left, setLeft] = useState(seconds);
  cb.current = onDone;
  useEffect(() => {
    end.current = Date.now() + seconds * 1000; setLeft(seconds);
    if (seconds <= 0) return;
    const id = setInterval(() => { const l = Math.max(0, Math.round((end.current - Date.now()) / 1000)); setLeft(l); if (l === 0) { clearInterval(id); cb.current && cb.current(); } }, 1000);
    return () => clearInterval(id);
  }, [seconds]);
  return left;
}

/* مسار محمي: بدون تسجيل دخول → صفحة الدخول ثم العودة (الخادم يرفض الطلبات فعليًا) */
export function useAuthRedirect() {
  const { me } = useStore(), { pathname } = useLocation();
  return me ? null : <Navigate replace to={'/login?next=' + encodeURIComponent(pathname)} />;
}

export function useDetail(path) {
  const [s, setS] = useState({ loading: true, error: '', status: 0, data: null });
  const load = useCallback(async (method, p) => {
    try { const data = await api(method || 'GET', p || path, method === 'POST' ? {} : undefined); setS({ loading: false, error: '', status: 200, data }); return data; }
    catch (e) { setS(x => ({ ...x, loading: false, error: e.message, status: e.status || 0 })); throw e; }
  }, [path]);
  useEffect(() => { load().catch(() => {}); }, [load]);
  return { ...s, load };
}

/* ملخص الحجز (يُستخدم في صفحة الدفع والنجاح والفشل) */
export function BookingSummary({ d, children }) {
  const { t, loc, hourLabel, dateLabel } = useI18n();
  const b = d.booking, s = d.stadium, perHour = Math.round(b.price / b.duration);
  return (
    <div className="panel pay-summary">
      <div className="pay-stadium">
        <img src={imgUrl(s.image)} alt="" onError={e => { e.currentTarget.src = '/images/placeholder.svg'; }} />
        <div><h3 data-no-i18n>{t(s.name)}</h3><p className="hint"><i className="fa-solid fa-location-dot"></i> {t(loc(s))}</p></div>
      </div>
      <dl className="pay-dl">
        <dt>{t('رقم الحجز')}</dt><dd><code className="pay-ref">{b.id}</code></dd>
        <dt>{t('التاريخ')}</dt><dd>{dateLabel(b.date)}</dd>
        <dt>{t('وقت البداية')}</dt><dd>{hourLabel(b.hour)}</dd>
        <dt>{t('وقت النهاية')}</dt><dd>{hourLabel(b.hour + b.duration)}</dd>
        <dt>{t('المدة')}</dt><dd>{t(b.duration + ' ساعة')}</dd>
        <dt>{t('سعر الساعة')}</dt><dd>{money(perHour)}</dd>
        <dt>{t('حالة الدفع')}</dt><dd><PayBadge status={b.status === 'confirmed' && !d.manual && !d.payment ? 'paid' : d.manual && d.manual.status !== 'cancelled' ? d.manual.status : d.payment ? d.payment.status : 'pending'} /></dd>
      </dl>
      <div className="pay-total"><span>{t('الإجمالي')}</span><b>{money(b.price)}</b></div>
      {children}
    </div>
  );
}

export function PayState({ loading, error, status }) {
  const { t } = useI18n();
  if (loading) return <div className="panel pay-center"><div className="pay-spinner" aria-hidden="true"></div><p className="hint">{t('جاري التحميل...')}</p></div>;
  return <div className="panel pay-center"><div className="big pay-ico bad"><i className="fa-solid fa-circle-exclamation"></i></div><h2>{t(status === 404 ? 'لم نعثر على هذا الحجز' : 'تعذّر تحميل البيانات')}</h2>
    <p className="hint">{t(error)}</p></div>;
}
