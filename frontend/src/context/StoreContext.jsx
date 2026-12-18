/* طبقة البيانات (كانت window.Store في public/js/store.js). تتحدث مع الخادم عبر /api ولا تخزّن حسابات أو حجوزات في المتصفح.
   الحالة تُحدَّث من الخادم عند التحميل وبعد كل تعديل وكل 20 ثانية. الصلاحيات والتحقق الحقيقي على الخادم. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { CONFIG } from '../config';
import { startOf } from '../utils/format';

const Ctx = createContext(null);
const EMPTY = { ready: false, me: null, stadiums: [], slots: new Map(), mine: [], stats: { stadiums: 0, bookings: 0, players: 0 } };

export function StoreProvider({ children }) {
  const [state, setState] = useState(EMPTY);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++seq.current;   // آخر طلب يفوز: لا يطغى رد قديم متأخر على بيانات أحدث
    try {
      const [me, st, sl, stats] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/stadiums'), api('GET', '/api/slots'), api('GET', '/api/stats')]);
      const slots = new Map();
      sl.slots.forEach(x => { const k = x[0] + '|' + x[1]; if (!slots.has(k)) slots.set(k, new Set()); slots.get(k).add(x[2]); });
      const mine = me.user ? (await api('GET', '/api/bookings/mine')).bookings : [];
      if (id === seq.current) setState({ ready: true, me: me.user, stadiums: st.stadiums, slots, mine, stats });
      return;
    } catch (e) { if (e.status) console.error(e); }   // انقطاع الشبكة: نُبقي آخر بيانات ونعيد المحاولة في الدورة التالية
    setState(s => (s.ready ? s : { ...s, ready: true }));
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 20000);
    return () => clearInterval(t);
  }, [refresh]);

  const actions = useMemo(() => ({
    refresh,
    register(d) { return api('POST', '/api/register', { name: d.name, email: d.email, phone: d.phone, password: d.password }); },   // لا جلسة: التأكيد مطلوب أولًا
    async login(email, password, portal) { const r = await api('POST', '/api/login', { email, password, portal }); await refresh(); return r.user; },
    async googleLogin(credential) { const r = await api('POST', '/api/auth/google', { credential }); await refresh(); return r.user; },
    async ownerRegister(d) { const r = await api('POST', '/api/owner/register', d); await refresh(); return r.user; },
    async logout() { try { await api('POST', '/api/logout'); } catch (e) { /* نتابع الخروج محليًا */ } setState(s => ({ ...s, me: null, mine: [] })); },
    async updateUser(patch) { const r = await api('POST', '/api/me', patch); await refresh(); return r.user; },
    changePassword(old, password) { return api('POST', '/api/me/password', { old, password }); },
    async createBooking(d) { const r = await api('POST', '/api/bookings', d); await refresh(); return r.booking; },
    async cancelBooking(id) { await api('POST', '/api/bookings/' + encodeURIComponent(id) + '/cancel'); await refresh(); },
    addMessage(m) { return api('POST', '/api/contact', m); },
    authConfig() { return api('GET', '/api/auth/config'); },
    resendVerification(payload) { return api('POST', '/api/auth/verify-email/resend', payload || {}); },
    async verifyEmail(payload) {   // يقبل {email, code} (الواجهة الحالية) أو نص الرابط (المسار الاحتياطي)
      const body = typeof payload === 'string' ? { token: payload } : (payload || {});
      const r = await api('POST', '/api/auth/verify-email', body); if (r.loggedIn) await refresh(); return r;
    },
    forgot(id) { return api('POST', '/api/auth/forgot', { id }); },
    otpVerify(phone, code) { return api('POST', '/api/auth/otp', { phone, code }); },
    resetInfo(token) { return api('GET', '/api/auth/reset/' + encodeURIComponent(token)); },
    resetPassword(token, password) { return api('POST', '/api/auth/reset', { token, password }); }
  }), [refresh]);

  const value = useMemo(() => {
    const taken = (stadiumId, date) => { const set = new Set(), cur = state.slots.get(stadiumId + '|' + date); if (cur) cur.forEach(h => set.add(h)); return set; };
    const hours = s => { const a = []; for (let h = s.open; h < s.close; h++) a.push(h); return a; };
    return {
      ...state, ...actions, api, taken, hours,
      stadium: id => state.stadiums.find(s => s.id === id) || null,
      freeSlotsToday(s) {
        const now = new Date(), p = n => String(n).padStart(2, '0');
        const t = taken(s.id, now.getFullYear() + '-' + p(now.getMonth() + 1) + '-' + p(now.getDate()));
        return hours(s).filter(h => !t.has(h) && h > now.getHours()).length;
      },
      isPast: (date, hour) => new Date(date + 'T' + String(hour).padStart(2, '0') + ':00:00') <= new Date(),
      canCancel(b, user) {   // للعرض فقط؛ الخادم يفرض نفس القواعد
        if (b.status !== 'confirmed') return { ok: false, why: 'الحجز ملغي بالفعل' };
        if (startOf(b) <= new Date()) return { ok: false, why: 'انتهى موعد الحجز' };
        if (user && user.role === 'admin') return { ok: true };
        if (startOf(b) - Date.now() < CONFIG.cancelHoursBefore * 3600 * 1000) return { ok: false, why: 'الإلغاء متاح قبل الموعد بـ ' + CONFIG.cancelHoursBefore + ' ساعة على الأقل' };
        return { ok: true };
      }
    };
  }, [state, actions]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useStore = () => useContext(Ctx);
