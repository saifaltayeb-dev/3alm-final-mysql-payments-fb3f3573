import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import { CONFIG } from '../config';
import { dateStr, money } from '../utils/format';
import QrCode from '../components/QrCode';
import { qrValue } from '../components/BookingQrModal';

const RULES = { name: [R.required, R.min(3)], phone: [R.required, R.phone] };

export default function Booking() {
  const { t, loc, hourLabel, dateLabel } = useI18n();
  const store = useStore();
  const { toast } = useUI();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [payOn, setPayOn] = useState(false);   // هل الدفع الإلكتروني مفعّل على الخادم؟ (يغيّر نص الزر فقط؛ الخادم هو من يقرر)
  useEffect(() => { api('GET', '/api/payments/config').then(c => setPayOn(!!c.enabled || !!c.demo)).catch(() => {}); }, []);
  const user = store.me, stadiums = store.stadiums;
  const today = dateStr(new Date());
  const maxDate = dateStr(new Date(Date.now() + CONFIG.maxDaysAhead * 864e5));
  const pre = sp.get('stadium');
  const [st, setSt] = useState(() => ({ id: stadiums.some(s => s.id === pre && s.bookable) ? pre : '', date: today, hour: null, duration: 1 }));
  const [info, setInfo] = useState(() => ({ name: user.name, phone: user.phone, notes: '' }));
  const [done, setDone] = useState(null);
  const [slotErr, setSlotErr] = useState('');
  const v = useValidation(RULES);
  const s = st.id ? store.stadium(st.id) : null;
  const patch = o => setSt(x => ({ ...x, ...o, hour: null }));

  // التحديث الدوري يغيّر خانات المواعيد فقط: إن حُجز الموعد المختار من آخر نُلغي اختياره (تبقى بيانات النموذج)
  useEffect(() => { if (!done && s && st.hour != null && store.taken(s.id, st.date).has(st.hour)) setSt(x => ({ ...x, hour: null })); }, [store.slots]); // eslint-disable-line

  async function confirmBooking() {
    setSlotErr('');
    const r = v.validate();
    let ok = r.ok;
    if (!s) { v.setError('stadium', 'اختر الملعب'); ok = false; }
    if (!st.date) { v.setError('date', 'اختر التاريخ'); ok = false; }
    if (s && st.hour == null) { setSlotErr('اختر موعدًا متاحًا'); ok = false; }
    if (!ok) { v.message('err', 'يرجى تصحيح الحقول المحددة قبل تأكيد الحجز'); return; }
    try {
      const b = await store.createBooking({ stadiumId: s.id, date: st.date, hour: st.hour, duration: st.duration, name: r.data.name.trim(), phone: r.data.phone.trim(), notes: info.notes.trim() });
      if (b.status === 'pending_payment') { toast('تم حجز الموعد مؤقتًا — أكمل الدفع لتأكيده'); nav('/checkout/' + b.id); return; }   // لا يُؤكَّد الحجز إلا بعد الدفع
      setDone(b); toast('تم تأكيد الحجز');
    } catch (err) { setSt(x => ({ ...x, hour: null })); v.message('err', err.message); }
  }

  let body;
  if (done) {
    body = (
      <div className="panel success-box"><div className="big"><i className="fa-solid fa-circle-check"></i></div><h2>{t('تم تأكيد حجزك')}</h2>
        <p className="hint" style={{ marginBottom: '14px' }}>{t('رقم الحجز: ')}<code>{done.id}</code></p>
        <p style={{ color: 'var(--text-dim)', marginBottom: '10px', lineHeight: 1.9 }}>{t(done.stadiumName)}<br />{t(dateLabel(done.date) + ' — ' + hourLabel(done.hour) + ' (' + done.duration + ' ساعة)')}<br />{t('الإجمالي: ' + money(done.price))}</p>
        <div className="qr-inline"><div className="qr-box"><QrCode value={qrValue(done.id)} size={160} label={t('رمز الحجز')} /></div>
          {done.verifyCode && <p className="qr-code"><span>{t('رمز التحقق')}</span><b data-no-i18n>{done.verifyCode}</b></p>}
          <p className="hint">{t('اعرض هذا الرمز لصاحب الملعب عند الوصول ليتحقق من حجزك.')}</p></div>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}><Link className="btn-primary" to="/my-booking">{t('حجوزاتي')}</Link><button className="btn-secondary" id="again" type="button" onClick={() => { setDone(null); setSt(x => ({ ...x, hour: null })); }}>{t('حجز آخر')}</button></div></div>
    );
  } else {
    const taken = s ? store.taken(s.id, st.date) : null;
    body = (
      <div className="book-layout">
        <form className="panel" id="bookForm" ref={v.ref} noValidate onSubmit={e => e.preventDefault()}>
          <div className="book-section"><div className="step-title"><b>1</b>{t(' اختر الملعب')}</div>
            <Field v={v} name="stadium"><select name="stadium" id="selS" aria-label={t('الملعب')} value={st.id} onChange={e => patch({ id: e.target.value })} {...v.input('stadium')}>
              <option value="">{t('— اختر الملعب —')}</option>
              {stadiums.map(x => <option key={x.id} value={x.id} disabled={!x.bookable}>{t(x.name + ' — ' + money(x.price) + (x.bookable ? '' : ' (محجوز بالكامل)'))}</option>)}
            </select></Field></div>
          <div className="book-section"><div className="step-title"><b>2</b>{t(' التاريخ والمدة')}</div>
            <div className="form-grid">
              <Field v={v} name="date" label="التاريخ" id="dt"><input type="date" id="dt" name="date" min={today} max={maxDate} value={st.date} onChange={e => patch({ date: e.target.value >= today && e.target.value <= maxDate ? e.target.value : today })} {...v.input('date')} /></Field>
              <div className="form-group"><label htmlFor="du">{t('المدة')}</label>
                <select id="du" name="duration" value={st.duration} onChange={e => patch({ duration: +e.target.value })}>
                  {[1, 2, 3].filter(n => n <= CONFIG.maxDuration).map(n => <option key={n} value={n}>{t(n + ' ساعة')}</option>)}
                </select></div>
            </div></div>
          <div className="book-section"><div className="step-title"><b>3</b>{t(' اختر الموعد')}</div>
            {s ? <>
              <div className="slots" id="slots">
                {store.hours(s).map(h => {
                  let dis = store.isPast(st.date, h);
                  for (let k = 0; k < st.duration; k++) if (taken.has(h + k) || h + k >= s.close) dis = true;
                  return <button key={h} type="button" className={'slot' + (st.hour === h ? ' selected' : '')} data-h={h} disabled={dis} onClick={() => setSt(x => ({ ...x, hour: h }))}>{hourLabel(h)}</button>;
                })}
              </div>
              <div className="legend"><span>{t('الخيارات المعطّلة محجوزة أو انتهى وقتها')}</span></div>
            </> : <p className="hint">{t('اختر الملعب أولًا لعرض المواعيد المتاحة.')}</p>}
            <div className="field-error" id="slotErr">{t(slotErr)}</div></div>
          <div className="book-section"><div className="step-title"><b>4</b>{t(' بيانات الحجز')}</div>
            <div className="form-grid">
              <Field v={v} name="name" label="الاسم" id="bn"><input id="bn" name="name" value={info.name} onChange={e => setInfo(x => ({ ...x, name: e.target.value }))} {...v.input('name')} /></Field>
              <Field v={v} name="phone" label="رقم الموبايل" id="bp"><input id="bp" name="phone" dir="ltr" value={info.phone} onChange={e => setInfo(x => ({ ...x, phone: e.target.value }))} placeholder="01012345678" {...v.input('phone')} /></Field>
              <div className="form-group full"><label htmlFor="bno">{t('ملاحظات (اختياري)')}</label><textarea id="bno" name="notes" rows="2" value={info.notes} onChange={e => setInfo(x => ({ ...x, notes: e.target.value }))} /></div>
            </div></div>
          <FormMessage v={v} />
        </form>
        <aside className="panel summary"><h3>{t('ملخص الحجز')}</h3>
          <dl><dt>{t('الملعب')}</dt><dd>{s ? t(s.name) : '—'}</dd><dt>{t('الموقع')}</dt><dd>{s ? t(loc(s)) : '—'}</dd><dt>{t('التاريخ')}</dt><dd>{dateLabel(st.date)}</dd>
            <dt>{t('الموعد')}</dt><dd>{st.hour != null ? hourLabel(st.hour) + ' – ' + hourLabel(st.hour + st.duration) : '—'}</dd></dl>
          <div className="total"><span>{t('الإجمالي')}</span><b>{s ? money(s.price * st.duration) : '—'}</b></div>
          <button className="btn-primary btn-block" id="confirmBtn" type="button" onClick={confirmBooking}>{t(payOn ? 'متابعة إلى الدفع' : 'تأكيد الحجز')}</button></aside>
      </div>
    );
  }
  return (
    <div className="page-wrap">
      <p className="section-label">Booking</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '24px' }}>{t('احجز ملعبك')}</h1>
      <div id="bookingRoot">{body}</div>
    </div>
  );
}
