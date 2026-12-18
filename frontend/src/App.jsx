import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import MainLayout from './layouts/MainLayout';
import Home from './pages/Home';
import Stadiums from './pages/Stadiums';
import Booking from './pages/Booking';
import MyBookings from './pages/MyBookings';
import Login from './pages/Login';
import Register from './pages/Register';
import Profile from './pages/Profile';
import Contact from './pages/Contact';
import About from './pages/About';
import Privacy from './pages/Privacy';
import StadiumPage from './pages/StadiumPage';
import Terms from './pages/Terms';
import OwnerLogin from './pages/OwnerLogin';
import OwnerRegister from './pages/OwnerRegister';
import OwnerDashboard from './pages/OwnerDashboard';
import Admin from './pages/Admin';
import NotFound from './pages/NotFound';
import Checkout from './pages/Checkout';
import PaymentResult from './pages/PaymentResult';
import PaymentSuccess from './pages/PaymentSuccess';
import PaymentFailed from './pages/PaymentFailed';
import PaymentProcessing from './pages/PaymentProcessing';
import PaymentHistory from './pages/PaymentHistory';
import Refunds from './pages/Refunds';
import RefundRequest from './pages/RefundRequest';
import SubscriptionPlans from './pages/SubscriptionPlans';
import SubscriptionCheckout from './pages/SubscriptionCheckout';
import SubscriptionManage from './pages/SubscriptionManage';
import SubscriptionResult from './pages/SubscriptionResult';
import OwnerFinance from './pages/OwnerFinance';
import AdminFinance from './pages/AdminFinance';
import Verify from './pages/Verify';
import Forgot from './pages/Forgot';
import Reset from './pages/Reset';
import VerifyEmail from './pages/VerifyEmail';

/* روابط النسخة القديمة (index.html, login.html ...) تُحوَّل للمسارات الجديدة مع الحفاظ على ?query */
const LEGACY = { 'index.html': '/', 'stadium.html': '/stadiums', 'booking.html': '/booking', 'my-booking.html': '/my-booking', 'login.html': '/login', 'register.html': '/register',
  'profile.html': '/profile', 'forgot.html': '/forgot', 'contact.html': '/contact', 'about.html': '/about', 'owner-register.html': '/owner-register', 'owner-login.html': '/owner-login',
  'owner-dashboard.html': '/owner-dashboard', 'admin.html': '/admin' };
function LegacyRedirect({ to }) { const { search } = useLocation(); return <Navigate replace to={to + search} />; }

export default function App() {
  return (
    <Routes>
      {Object.keys(LEGACY).map(k => <Route key={k} path={'/' + k} element={<LegacyRedirect to={LEGACY[k]} />} />)}
      <Route element={<MainLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/stadiums" element={<Stadiums />} />
        <Route path="/stadium/:id" element={<StadiumPage />} />
        <Route path="/booking" element={<Booking />} />
        <Route path="/my-booking" element={<MyBookings />} />
        <Route path="/login" element={<Login />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset/:token" element={<Reset />} />
        <Route path="/verify-email/:token" element={<VerifyEmail />} />
        <Route path="/register" element={<Register />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/about" element={<About />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/owner-register" element={<OwnerRegister />} />
        <Route path="/owner-login" element={<OwnerLogin />} />
        <Route path="/owner-dashboard" element={<OwnerDashboard />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/checkout/:bookingId" element={<Checkout />} />
        <Route path="/payment/result/:paymentId" element={<PaymentResult />} />
        <Route path="/payment/success/:paymentId" element={<PaymentSuccess />} />
        <Route path="/payment/failed/:paymentId" element={<PaymentFailed />} />
        <Route path="/payment/processing/:paymentId" element={<PaymentProcessing />} />
        <Route path="/payments" element={<PaymentHistory />} />
        <Route path="/refunds" element={<Refunds />} />
        <Route path="/refunds/request/:bookingId" element={<RefundRequest />} />
        <Route path="/owner/finance" element={<OwnerFinance />} />
        <Route path="/owner/subscription" element={<SubscriptionPlans />} />
        <Route path="/owner/subscription/manage" element={<SubscriptionManage />} />
        <Route path="/owner/subscription/checkout/:planId" element={<SubscriptionCheckout />} />
        <Route path="/subscription/result/:paymentId" element={<SubscriptionResult />} />
        <Route path="/admin/finance" element={<AdminFinance />} />
        <Route path="/v/:ref" element={<Verify />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
