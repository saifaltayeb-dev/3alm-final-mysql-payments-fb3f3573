import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
/* نفس ترتيب ملفات CSS في صفحات HTML الأصلية — الملفات منسوخة حرفيًا */
import './styles/style.css';
import './styles/stadium-page.css';
import './styles/pages.css';
import './styles/ltr.css';
import './styles/payment.css';
import './styles/finance.css';   // صفحات المالية والاشتراكات
import './styles/mobile.css';   // تحسينات الهاتف   // صفحات الدفع (ملف جديد)
import App from './App.jsx';
import { I18nProvider, applyDir } from './context/I18nContext';
import { StoreProvider } from './context/StoreContext';
import { UIProvider, applyTheme } from './context/UIContext';
import { DialogProvider } from './context/DialogContext';

/* اللغة والثيم قبل أول رسم لتفادي الوميض */
applyDir(localStorage.getItem('3alm_lang') === 'en' ? 'en' : 'ar');
applyTheme(localStorage.getItem('3alm_theme') === 'light');

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <I18nProvider><UIProvider><DialogProvider><StoreProvider><App /></StoreProvider></DialogProvider></UIProvider></I18nProvider>
    </BrowserRouter>
  </StrictMode>
);
