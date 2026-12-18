/* إعدادات الواجهة فقط (كانت window.CONFIG في public/js/data.js).
   قواعد الإلغاء والحجز تُفرض أيضًا على الخادم (server/server.js) — هذه القيم للعرض فقط. */
export const CONFIG = {
  cancelHoursBefore: 24,   // الإلغاء المجاني قبل الموعد بـ 24 ساعة
  maxDaysAhead: 60,
  maxDuration: 3,
  currency: 'EGP'
};
