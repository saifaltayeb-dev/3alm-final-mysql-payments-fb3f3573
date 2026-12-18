/* شريط نقاط الثقة: الرقم + الشريط + التصنيف بالعربية. يُستخدم بجانب الاسم (compact) وفي صفحة الحساب. */
import { useI18n } from '../context/I18nContext';

export default function TrustMeter({ trust, compact }) {
  const { t } = useI18n();
  if (!trust) return null;
  const max = trust.max || 100, score = Math.max(0, Math.min(max, trust.score));
  return (
    <div className={'trust' + (compact ? ' trust-compact' : '')}>
      <div className="trust-top">
        <span className="trust-name">{t('نقاط الثقة')}</span>
        <b className="trust-score" data-no-i18n>{score}<span className="trust-of">/{max}</span></b>
      </div>
      <div className="trust-bar" role="progressbar" aria-valuenow={score} aria-valuemin="0" aria-valuemax={max} aria-label={t('نقاط الثقة')}>
        <span className="trust-fill" style={{ width: (score / max) * 100 + '%' }}></span>
      </div>
      <div className="trust-level">{t(trust.level)}</div>
    </div>
  );
}
