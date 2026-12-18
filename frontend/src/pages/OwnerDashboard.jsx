/* لوحة صاحب الملعب. كل البيانات من /api/owner/* والخادم يقيّدها بحساب المالك الحالي فقط. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { useDialog } from '../context/DialogContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import StadiumForm, { HourOptions } from '../components/StadiumForm';
import PayQueue from '../components/PayQueue';
import PaySettings from '../components/PaySettings';
import BookingQrModal from '../components/BookingQrModal';
import VerifyBooking from '../components/VerifyBooking';
import { dateStr, imgUrl, money, startOf } from '../utils/format';

const realOnly = list => list.filter(b => b.status === 'confirmed' || b.status === 'cancelled');   // الحجوزات غير المدفوعة/المنتهية لا تظهر كحجوزات
const kind = b => b.status === 'cancelled' ? 'cancelled' : (startOf(b) <= new Date() ? 'past' : 'upcoming');
const LAB = { upcoming: ['confirmed', 'مؤكد'], past: ['done', 'منتهي'], cancelled: ['cancelled', 'ملغي'] };
const BY = { owner: 'ألغيته أنت', user: 'ألغاه العميل', admin: 'ألغته الإدارة' };
const TABS = [['all', 'الكل'], ['upcoming', 'القادمة'], ['past', 'السابقة'], ['cancelled', 'الملغية']];
const ADD_RULES = { name: [R.required, R.min(3)], address: [R.required, R.min(3)] };
const BLOCK_RULES = { date: [R.required] };

/* تصغير الصورة قبل الرفع (JPEG حتى 1400px) */
function toJpeg(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return rej(new Error('الصورة يجب أن تكون JPG أو PNG أو WEBP'));
    const fr = new FileReader(); fr.onerror = () => rej(new Error('ملف الصورة غير صالح'));
    fr.onload = () => {
      const img = new Image(); img.onerror = () => rej(new Error('ملف الصورة غير صالح'));
      img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.82)); };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function AddStadium({ onAdd }) {
  const { t } = useI18n();
  const v = useValidation(ADD_RULES);
  async function submit(e) {
    e.preventDefault();
    const r = v.validate(); if (!r.ok) return;
    try { await onAdd({ name: r.data.name.trim(), address: r.data.address.trim() }); } catch (err) { v.serverError(err); }
  }
  return (
    <div className="panel"><h3>{t('إضافة ملعب جديد')}</h3>
      <form id="addForm" ref={v.ref} className="form-grid" noValidate onSubmit={submit}>
        <Field v={v} name="name" label="اسم الملعب" id="an"><input id="an" name="name" {...v.input('name')} /></Field>
        <Field v={v} name="address" label="العنوان والموقع" id="aa"><input id="aa" name="address" {...v.input('address')} /></Field>
        <div className="full"><button className="btn-primary" type="submit">{t('إضافة')}</button></div>
        <FormMessage v={v} />
      </form></div>
  );
}

export default function OwnerDashboard() {
  const { t, hourLabel } = useI18n();
  const store = useStore(), { api } = store;
  const { toast } = useUI(), { alert: alertDlg, confirm, prompt } = useDialog();
  const [stadiums, setStadiums] = useState([]), [bookings, setBookings] = useState([]), [blocks, setBlocks] = useState([]);
  const [sel, setSel] = useState(null), [tab, setTab] = useState('all'), [addOpen, setAddOpen] = useState(false), [version, setVersion] = useState(0);
  const [availDate, setAvailDate] = useState(() => dateStr(new Date()));
  const [qr, setQr] = useState(null);
  const [fullDay, setFullDay] = useState(false);
  const selRef = useRef(null); selRef.current = sel;
  const bv = useValidation(BLOCK_RULES);
  const fail = e => toast(e.message);
  const sUrl = (p, id = sel) => '/api/owner/stadiums/' + encodeURIComponent(id) + p;
  const s = stadiums.find(x => x.id === sel);

  const loadAll = useCallback(async forceSel => {
    const [a, b] = await Promise.all([api('GET', '/api/owner/stadiums'), api('GET', '/api/owner/bookings')]);
    let cur = forceSel || selRef.current;
    if (!cur || !a.stadiums.some(x => x.id === cur)) cur = a.stadiums[0] && a.stadiums[0].id;
    const bl = cur ? (await api('GET', sUrl('/blocks', cur))).blocks : [];
    setStadiums(a.stadiums); setBookings(realOnly(b.bookings)); setSel(cur || null); setBlocks(bl); setVersion(x => x + 1);
  }, [api]);
  const loadBookings = useCallback(async () => setBookings(realOnly((await api('GET', '/api/owner/bookings')).bookings)), [api]);

  useEffect(() => { loadAll().catch(fail); const i = setInterval(() => { if (!document.hidden) loadBookings().catch(() => {}); }, 30000); return () => clearInterval(i); }, []); // eslint-disable-line

  const ok = bookings.filter(b => b.status === 'confirmed'), up = ok.filter(b => kind(b) === 'upcoming');
  const kpis = [[stadiums.length, 'ملاعبي'], [up.length, 'حجوزات قادمة'], [ok.length, 'حجوزات مؤكدة'], [money(ok.reduce((n, b) => n + b.price, 0)), 'قيمة الحجوزات المؤكدة'], [bookings.length - ok.length, 'حجوزات ملغية']];

  async function pick(id) { setSel(id); try { setBlocks((await api('GET', sUrl('/blocks', id))).blocks); } catch (err) { fail(err); } }
  async function addStadium(body) {
    const r = await api('POST', '/api/owner/stadiums', body);
    setAddOpen(false); await loadAll(r.stadium.id); toast('تمت إضافة الملعب');
  }
  async function saveStadium(body) { await api('PUT', sUrl(''), body); await store.refresh(); await loadAll(); }
  async function onFiles(e) {
    const files = Array.from(e.target.files); e.target.value = '';
    for (const f of files) {
      try { toast('جارٍ رفع الصورة...'); const r = await api('POST', sUrl('/images'), { dataUrl: await toJpeg(f) }); setStadiums(l => l.map(x => x.id === sel ? r.stadium : x)); }
      catch (err) { fail(err); break; }
    }
    store.refresh();
  }
  async function delImage(p) {
    if (!(await confirm('حذف هذه الصورة؟', { tone: 'danger', title: 'حذف صورة', okLabel: 'حذف' }))) return;
    try { const r = await api('DELETE', sUrl('/images'), { path: p }); setStadiums(l => l.map(x => x.id === sel ? r.stadium : x)); store.refresh(); } catch (err) { fail(err); }
  }
  async function addBlock(e) {
    e.preventDefault();
    const f = bv.ref.current.elements, r = bv.validate(); if (!r.ok) return;
    const full = f.full.checked;
    const body = { date: f.date.value, from: full ? 0 : +f.from.value, to: full ? 24 : +f.to.value, reason: f.reason.value.trim() };
    if (body.from >= body.to) return bv.setError('from', 'حدّد فترة صحيحة (من/إلى)');
    bv.setError('from', '');
    try { const res = await api('POST', sUrl('/blocks'), body); setBlocks(res.blocks); setAvailDate(body.date); f.reason.value = ''; bv.message('ok', 'تم إغلاق الفترة'); await store.refresh(); }
    catch (err) { bv.serverError(err); }
  }
  async function delBlock(id) {
    try { setBlocks((await api('DELETE', sUrl('/blocks/' + id))).blocks); toast('تم فتح الفترة'); store.refresh(); } catch (err) { fail(err); }
  }
  async function cancelBooking(id) {
    const reason = await prompt('اكتب سبب الإلغاء (اختياري). سيظهر للعميل في «حجوزاتي».', { title: 'إلغاء الحجز', okLabel: 'إلغاء الحجز', cancelLabel: 'تراجع', placeholder: 'مثال: صيانة الملعب', maxLength: 200, tone: 'danger' });
    if (reason === null) return;
    try {
      await api('POST', '/api/owner/bookings/' + encodeURIComponent(id) + '/cancel', { reason: reason.trim() });
      await loadBookings(); store.refresh();
      await alertDlg('تم إلغاء الحجز وتحرير الموعد. سيظهر السبب للعميل في «حجوزاتي».', { title: 'تم الإلغاء' });
    } catch (err) { fail(err); }
  }

  // شبكة اليوم
  const taken = new Map(), shut = new Map();
  if (s) {
    bookings.filter(b => b.stadiumId === s.id && b.date === availDate && b.status === 'confirmed').forEach(b => { for (let k = 0; k < b.duration; k++) taken.set(b.hour + k, b); });
    blocks.filter(x => x.date === availDate).forEach(x => { for (let h = x.from; h < x.to; h++) shut.set(h, x); });
  }
  const rows = bookings.filter(b => tab === 'all' || kind(b) === tab);

  return (
    <div className="page-wrap">
      <p className="section-label">Owner Dashboard</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '20px' }}>{t('لوحة صاحب الملعب')}</h1>
      <div className="admin-grid" id="ownKpis">{kpis.map((k, i) => <div className="kpi" key={i}><div className="kv">{k[0]}</div><div className="kl">{t(k[1])}</div></div>)}</div>
      <div className="panel fin-current" id="ownMoney"><div><b>{t('المالية والاشتراك')}</b>
        <p className="hint">{t('اعرف صافي مستحقاتك وعمولة المنصة على كل حجز، وتابع اشتراكك (بريميوم 500 جنيه / 90 يومًا بعمولة 0% أو المجاني بعمولة 10%).')}</p></div>
        <div className="fin-actions"><a className="btn-primary btn-small" href="/owner/finance">{t('الأرباح والعمولات')}</a><a className="btn-secondary btn-small" href="/owner/subscription">{t('الاشتراك')}</a></div></div>
      <div className="tabs" id="ownTabs">
        {stadiums.map(x => <button key={x.id} className={'filter-tab' + (x.id === sel ? ' active-tab' : '')} data-s={x.id} onClick={() => pick(x.id)}>{t(x.name)}</button>)}
        <button className="filter-tab" id="addS" type="button" onClick={() => setAddOpen(true)}>{t('+ إضافة ملعب')}</button>
      </div>
      <div id="addStadiumBox">{addOpen && <AddStadium onAdd={addStadium} />}</div>

      <div className="panel" id="ownEdit">{s && <>
        <h2>{t('بيانات الملعب')}</h2>
        {!s.published && <div className="banner">{t('ملعبك غير ظاهر للجمهور بعد. أكمل البيانات وفعّل «نشر الملعب» ثم احفظ.')}</div>}
        <StadiumForm stadium={s} formId="editForm" version={version} onSave={saveStadium} />
      </>}</div>

      <VerifyBooking />
      <PayQueue base="/api/owner" onChange={loadBookings} />
      <div className="panel" id="ownPay">{s && s.paySettings && <PaySettings s={s} base={'/api/owner/stadiums/' + encodeURIComponent(s.id) + '/payment'} onSaved={st => { setStadiums(l => l.map(x => x.id === st.id ? st : x)); store.refresh(); }} />}</div>

      <div className="panel" id="ownImages">{s && <>
        <h2>{t('صور الملعب')}</h2>
        {s.images.length
          ? <div className="thumbs">{s.images.map(p => <div className="thumb" key={p}><img src={imgUrl(p)} alt="" /><button type="button" data-del={p} aria-label={t('حذف')} onClick={() => delImage(p)}>×</button></div>)}</div>
          : <p className="hint" style={{ marginBottom: '12px' }}>{t('لم تضف صورًا بعد.')}</p>}
        <label className="btn-secondary btn-small" style={{ display: 'inline-block', cursor: 'pointer' }}>{t('+ إضافة صور')}<input type="file" id="imgInput" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={onFiles} /></label>
        <p className="hint" style={{ marginTop: '8px' }}>{t('حتى 8 صور. تُصغَّر الصورة تلقائيًا قبل الرفع، وتظهر كلها للزوار في معرض صور الملعب.')}</p>
      </>}</div>

      <div className="panel" id="ownAvail">{s && <>
        <h2>{t('المواعيد المتاحة')}</h2>
        <div className="form-group" style={{ maxWidth: '240px', marginBottom: '14px' }}><label htmlFor="availDate">{t('التاريخ')}</label><input type="date" id="availDate" value={availDate} onChange={e => setAvailDate(e.target.value || availDate)} /></div>
        <div id="availGrid">
          <div className="slots wide">{store.hours(s).map(h => {
            const b = taken.get(h), x = shut.get(h);
            if (b) return <button key={h} type="button" className="slot booked" disabled title={b.name}>{hourLabel(h)} — {b.name}</button>;
            if (x) return <button key={h} type="button" className="slot blocked" disabled title={x.reason}>{hourLabel(h) + ' — '}{t('مغلق')}</button>;
            return <button key={h} type="button" className="slot free" disabled>{hourLabel(h) + ' — '}{t('متاح')}</button>;
          })}</div>
          <p className="hint" style={{ marginTop: '10px' }}>{t('ساعات العمل: ') + hourLabel(s.open) + ' – ' + hourLabel(s.close) + t('. غيّرها من نموذج بيانات الملعب أعلاه.')}</p>
        </div>
        <h3 style={{ margin: '24px 0 6px', fontSize: '.98rem' }}>{t('إغلاق فترة معيّنة (صيانة / حجز خاص / إجازة)')}</h3>
        <p className="hint" style={{ marginBottom: '12px' }}>{t('الفترات المغلقة تظهر للزوار كمواعيد غير متاحة. لا يمكن إغلاق فترة بها حجز مؤكد؛ ألغِ الحجز أولًا.')}</p>
        <form id="blockForm" key={s.id} ref={bv.ref} className="form-grid" noValidate onSubmit={addBlock}>
          <Field v={bv} name="date" label="التاريخ" id="bfDate"><input type="date" id="bfDate" name="date" min={dateStr(new Date())} defaultValue={availDate} {...bv.input('date')} /></Field>
          <div className="form-group"><label htmlFor="bfReason">{t('السبب (اختياري)')}</label><input id="bfReason" name="reason" maxLength="100" /></div>
          <Field v={bv} name="from" label="من الساعة" id="bfFrom"><select id="bfFrom" name="from" defaultValue={s.open} disabled={fullDay}><HourOptions from={0} to={23} /></select></Field>
          <div className="form-group"><label htmlFor="bfTo">{t('إلى الساعة')}</label><select id="bfTo" name="to" defaultValue={s.close} disabled={fullDay}><HourOptions from={1} to={24} /></select></div>
          <div className="full checks"><label><input type="checkbox" name="full" checked={fullDay} onChange={e => setFullDay(e.target.checked)} />{t(' اليوم كاملًا')}</label></div>
          <div className="full"><button className="btn-primary" type="submit">{t('إغلاق هذه الفترة')}</button></div>
          <FormMessage v={bv} />
        </form>
        <h3 style={{ margin: '22px 0 8px', fontSize: '.95rem' }}>{t('الفترات المغلقة القادمة')}</h3>
        <div className="table-wrap" id="blockList">
          {blocks.length
            ? <table className="bookings-table"><thead><tr><th>{t('التاريخ')}</th><th>{t('الفترة')}</th><th>{t('السبب')}</th><th></th></tr></thead><tbody>
              {blocks.map(x => <tr key={x.id}><td data-label={t('التاريخ')}>{x.date}</td><td data-label={t('الفترة')}>{hourLabel(x.from) + ' – ' + hourLabel(x.to)}</td><td data-label={t('السبب')} data-no-i18n>{x.reason || '—'}</td><td className="actions" data-label=""><button className="btn-danger" data-bdel={x.id} onClick={() => delBlock(x.id)}>{t('حذف')}</button></td></tr>)}
            </tbody></table>
            : <p className="hint">{t('لا توجد فترات مغلقة.')}</p>}
        </div>
      </>}</div>

      <BookingQrModal booking={qr} onClose={() => setQr(null)} hint="هذا رمز حجز العميل. امسحه بكاميرا الموبايل لفتح صفحة التحقق، أو اعرضه للعميل إن فقد رمزه." />
      <div className="panel"><h2>{t('حجوزات ملاعبك')}</h2>
        <div className="tabs" id="bkTabs">{TABS.map(x => <button key={x[0]} className={'filter-tab' + (tab === x[0] ? ' active-tab' : '')} data-t={x[0]} onClick={() => setTab(x[0])}>{t(x[1])}</button>)}</div>
        <div className="table-wrap" id="ownBookings">
          {rows.length
            ? <table className="bookings-table"><thead><tr>{['رقم الحجز', 'الملعب', 'العميل', 'الموبايل', 'الموعد', 'السعر', 'ملاحظات', 'الحالة'].map(h => <th key={h}>{t(h)}</th>)}<th></th></tr></thead><tbody>
              {rows.map(b => {
                const k = kind(b), l = LAB[k];
                return (
                  <tr key={b.id}>
                    <td data-label={t('رقم الحجز')}><small className="mono">{b.id}</small></td><td data-label={t('الملعب')}>{t(b.stadiumName)}</td>
                    <td data-label={t('العميل')} data-no-i18n>{b.name}{b.userTrust && <><br /><small className="trust-chip" title={t('نقاط الثقة')}>{t('ثقة')} {b.userTrust.score}/{b.userTrust.max}</small></>}</td><td data-label={t('الموبايل')} dir="ltr">{b.phone}</td>
                    <td data-label={t('الموعد')}>{b.date + ' ' + hourLabel(b.hour) + ' – ' + hourLabel(b.hour + b.duration)}</td><td data-label={t('السعر')}>{money(b.price)}</td><td data-label={t('ملاحظات')} data-no-i18n>{b.notes || '—'}</td>
                    <td data-label={t('الحالة')}><span className={'status ' + l[0]}>{t(l[1])}</span>{k === 'cancelled' && b.cancelledBy && <><br /><small className="hint">{t(BY[b.cancelledBy])}</small></>}</td>
                    <td className="actions" data-label=""><button className="btn-secondary btn-small" data-oqr={b.id} onClick={() => setQr(b)}>{t('رمز QR')}</button>
                      {k === 'upcoming' && <button className="btn-danger" data-ocancel={b.id} onClick={() => cancelBooking(b.id)}>{t('إلغاء')}</button>}</td>
                  </tr>
                );
              })}
            </tbody></table>
            : <p className="hint">{t('لا توجد حجوزات في هذا القسم.')}</p>}
        </div>
      </div>
    </div>
  );
}
