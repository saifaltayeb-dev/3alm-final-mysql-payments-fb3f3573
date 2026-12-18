/* الهيكل المشترك لكل الصفحات (كان buildShell/guard في public/js/ui.js):
   الشريط الجانبي والسفلي حسب حالة الدخول، التوست، الفوتر، وحماية الصفحات حسب الدور. */
import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import StadiumModal from '../components/StadiumModal';
import TrustMeter from '../components/TrustMeter';

/* مفتاح الصفحة (للعنصر النشط في القوائم) */
const PAGE = { '/': 'index', '/stadiums': 'stadium', '/booking': 'booking', '/my-booking': 'my-booking', '/login': 'login', '/register': 'register', '/profile': 'profile',
  '/contact': 'contact', '/about': 'about', '/owner-register': 'owner-register', '/owner-login': 'owner-login', '/owner-dashboard': 'owner-dashboard', '/admin': 'admin',
  '/payments': 'payments', '/refunds': 'refunds', '/owner/finance': 'owner-finance', '/owner/subscription': 'owner-subscription', '/owner/subscription/manage': 'owner-subscription',
  '/owner/subscription/checkout': 'owner-subscription', '/admin/finance': 'admin-finance' };
/* الصلاحية المطلوبة (كانت data-auth في كل صفحة HTML) */
const AUTH = { '/booking': 'user', '/my-booking': 'user', '/profile': 'user', '/owner-dashboard': 'owner', '/admin': 'admin',
  '/payments': 'user', '/refunds': 'user', '/owner/finance': 'owner', '/owner/subscription': 'owner', '/admin/finance': 'admin' };
/* مسارات فرعية بمتغيّرات (مثل /refunds/request/BK-...): نحدد صلاحيتها من بادئتها */
const needFor = path => AUTH[path] || (path.startsWith('/owner/') ? 'owner' : path.startsWith('/admin/') ? 'admin'
  : path.startsWith('/refunds') || path.startsWith('/payments') || path.startsWith('/payment/') || path.startsWith('/checkout/') ? 'user'
  : path.startsWith('/subscription/') ? 'owner' : '');
const TITLE = { '/': 'الرئيسية', '/stadiums': 'الملاعب', '/booking': 'الحجز', '/my-booking': 'حجوزاتي', '/login': 'تسجيل الدخول', '/register': 'إنشاء حساب', '/profile': 'حسابي',
  '/contact': 'تواصل معنا', '/about': 'من نحن', '/owner-register': 'تسجيل صاحب ملعب', '/owner-login': 'دخول أصحاب الملاعب', '/owner-dashboard': 'لوحة صاحب الملعب', '/admin': 'لوحة التحكم' };

export default function MainLayout() {
  const { t, EN, lang, setLang } = useI18n();
  const { ready, me: u, logout } = useStore();
  const { toastS, light, toggleTheme } = useUI();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  const page = PAGE[pathname] || (pathname.startsWith('/owner/subscription') ? 'owner-subscription' : pathname.startsWith('/owner/') ? 'owner-dashboard'
    : pathname.startsWith('/admin/') ? 'admin' : pathname.startsWith('/refunds') ? 'refunds' : pathname.startsWith('/payments') ? 'payments' : ''), need = needFor(pathname);

  useEffect(() => { setOpen(false); if (!window.location.hash) window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => { document.title = t((TITLE[pathname] ? TITLE[pathname] + ' — ' : '') + '3ALM ELSHABAB'); }, [pathname, lang]); // eslint-disable-line
  useEffect(() => { document.body.dataset.page = page; if (need) document.body.dataset.auth = need; else delete document.body.dataset.auth; }, [page, need]);

  if (!ready) return null;   // نفس الأصل: لا شيء يُعرض قبل أول رد من الخادم
  if (need && !u) return <Navigate replace to={(need === 'owner' ? '/owner-login' : '/login') + '?next=' + encodeURIComponent(pathname + search)} />;
  const denied = need && ((need === 'admin' && u.role !== 'admin') || (need === 'owner' && u.role !== 'owner')) ? need : '';   // العرض فقط؛ الخادم يرفض الطلبات فعليًا

  const nav = (to, icon, label, key, cls) => (
    <li className={'nav-item' + (page === key ? ' active' : '') + (cls ? ' ' + cls : '')}><Link to={to}><i className={icon}></i>{' '}<span>{t(label)}</span></Link></li>
  );
  const bn = (to, icon, label, key) => (
    <Link to={to} className={'bottom-nav-item' + (page === key ? ' active' : '')}><i className={icon}></i><span>{t(label)}</span></Link>
  );
  const doLogout = async e => { e.preventDefault(); await logout(); window.location.assign('/login'); };

  return (
    <>
      <div className={'sidebar-overlay' + (open ? ' open' : '')} id="sidebarOverlay" onClick={() => setOpen(false)}></div>
      <button className={'mobile-menu-btn' + (open ? ' open' : '')} id="mobileMenuBtn" aria-label={t('القائمة')} onClick={() => setOpen(o => !o)}><span></span><span></span><span></span></button>
      <nav className="mobile-bottom-nav"><div className="bottom-nav-items">
        {bn('/', 'fa-solid fa-house', 'الرئيسية', 'index')}{bn('/stadiums', 'fa-solid fa-futbol', 'الملاعب', 'stadium')}
        {bn('/booking', 'fa-regular fa-calendar-check', 'الحجز', 'booking')}
        {u ? bn('/my-booking', 'fa-solid fa-calendar-days', 'حجوزاتي', 'my-booking') : bn('/login', 'fa-solid fa-right-to-bracket', 'دخول', 'login')}
        <button className="bottom-nav-item" id="moreBtn" onClick={() => setOpen(true)}><i className="fa-solid fa-bars"></i><span>{t('المزيد')}</span></button>
      </div></nav>
      <div className={'toast' + (toastS.show ? ' show' : '')} id="toast">{t(toastS.msg)}</div>
      <aside className={'sidebar' + (open ? ' open' : '')} id="sidebar">
        <div className="sidebar-logo"><div className="logo-icon"><i className="fa-solid fa-futbol" style={{ color: '#0a0f0d' }}></i></div>
          <div className="logo-text">3ALM ELSHABAB<span>{t('منصة حجز ملاعب سوهاج')}</span></div></div>
        {u && <div className="acct-box"><div className="acct-avatar">{u.name.trim().charAt(0) || '?'}</div><div className="acct-info"><div className="acct-name" data-no-i18n>{u.name}</div><div className="acct-mail" data-no-i18n>{u.email}</div>
          {u.role === 'user' && <TrustMeter trust={u.trust} compact />}</div></div>}
        <span className="nav-section-label">{t('القائمة')}</span>
        <ul className="nav-list">{nav('/', 'fa-solid fa-house', 'الرئيسية', 'index')}{nav('/stadiums', 'fa-solid fa-futbol', 'الملاعب', 'stadium')}{nav('/booking', 'fa-regular fa-calendar-check', 'الحجز', 'booking')}</ul>
        <span className="nav-section-label" style={{ marginTop: '8px' }}>{t('الحساب')}</span>
        <ul className="nav-list">
          {u ? <>
            {nav('/profile', 'fa-regular fa-user', 'حسابي', 'profile')}{nav('/my-booking', 'fa-solid fa-calendar-days', 'حجوزاتي', 'my-booking')}
            {nav('/payments', 'fa-regular fa-receipt', 'سجل المدفوعات', 'payments')}
            {u.role === 'admin' && nav('/admin', 'fa-solid fa-gauge-high', 'لوحة التحكم', 'admin')}
            {u.role === 'admin' && nav('/admin/finance', 'fa-solid fa-coins', 'المالية والاشتراكات', 'admin-finance')}
            {u.role === 'owner' && nav('/owner-dashboard', 'fa-solid fa-store', 'لوحة صاحب الملعب', 'owner-dashboard')}
            {u.role === 'owner' && nav('/owner/finance', 'fa-solid fa-coins', 'الأرباح والعمولات', 'owner-finance')}
            {u.role === 'owner' && nav('/owner/subscription', 'fa-solid fa-crown', 'الاشتراك', 'owner-subscription')}
            <li className="nav-item logout"><a href="#" id="logoutLink" onClick={doLogout}><i className="fa-solid fa-right-from-bracket"></i>{' '}<span>{t('تسجيل الخروج')}</span></a></li>
          </> : <>{nav('/register', 'fa-solid fa-user-plus', 'إنشاء حساب', 'register')}{nav('/login', 'fa-solid fa-right-to-bracket', 'تسجيل الدخول', 'login')}</>}
          {nav('/contact', 'fa-regular fa-envelope', 'تواصل', 'contact')}{nav('/about', 'fa-solid fa-circle-info', 'عنا', 'about')}
        </ul>
        {!u && <>
          <span className="nav-section-label" style={{ marginTop: '8px' }}>{t('أصحاب الملاعب')}</span>
          <ul className="nav-list">{nav('/owner-register', 'fa-solid fa-store', 'تسجيل صاحب ملعب', 'owner-register')}{nav('/owner-login', 'fa-solid fa-key', 'دخول أصحاب الملاعب', 'owner-login')}</ul>
        </>}
        <div style={{ marginTop: 'auto' }}>
          <button className="theme-toggle lang-btn" id="langBtn" data-no-i18n onClick={() => setLang(EN ? 'ar' : 'en')}>
            <div className="theme-toggle-label"><span style={{ fontSize: '1rem' }}>🌐</span><span>{EN ? 'العربية' : 'English'}</span></div>
            <div style={{ fontSize: '.75rem', opacity: '.6', letterSpacing: '1px' }}>AR / EN</div>
          </button>
          <button className="theme-toggle" id="themeBtn" style={{ width: '100%', cursor: 'pointer' }} onClick={toggleTheme}>
            <div className="theme-toggle-label"><span className="theme-toggle-icon">{light ? '☀️' : '🌙'}</span><span className="theme-toggle-text">{t(light ? 'الوضع الليلي' : 'الوضع النهاري')}</span></div>
            <div className="theme-toggle-switch"></div>
          </button>
        </div>
      </aside>
      <main>
        {denied
          ? <div className="page-wrap narrow"><div className="panel gate"><h2>{t('غير مصرّح')}</h2><p>{t(denied === 'owner' ? 'هذه الصفحة لأصحاب الملاعب فقط.' : 'هذه الصفحة للمسؤولين فقط.')}</p><Link className="btn-primary" to="/">{t('العودة للرئيسية')}</Link></div></div>
          : <Outlet />}
      </main>
      <footer>
        <span className="footer-brand">⚽ 3ALM ELSHABAB</span>
        <span>© 2026 — All Rights Reserved</span>
        <span>support@3almelshabab.com</span>
        <Link to="/privacy">{t('سياسة الخصوصية')}</Link>
        <Link to="/terms">{t('الشروط والأحكام')}</Link>
      </footer>
      <StadiumModal />
    </>
  );
}
