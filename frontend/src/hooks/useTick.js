import { useEffect, useState } from 'react';
/* يعيد الرسم كل ms ميلي ثانية (لتحديث حالات الوقت: قادم / منتهي / قابل للإلغاء) */
export function useTick(ms) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(n => n + 1), ms); return () => clearInterval(t); }, [ms]);
}
