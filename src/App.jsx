import React, { useCallback } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { LanguageProvider } from './context/LanguageContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WebNavbar } from './components/Navigation/WebNavbar';
import { WebFooter } from './components/Navigation/WebFooter';
import { AccountPage } from './components/Navigation/AccountPage';
import { BookingsPage } from './components/Navigation/BookingsPage';
import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { LandingPage } from './components/Landing/LandingPage';
import { CustomerDashboard } from './components/Customer/CustomerDashboard';
import { WorkerDashboard } from './components/Worker/WorkerDashboard';

// Code-split admin dashboards & governance views for optimal initial bundle performance
const SocietyDashboard = React.lazy(() => import('./components/SocietyAdmin/SocietyDashboard').then(m => ({ default: m.SocietyDashboard })));
const FederationDashboard = React.lazy(() => import('./components/FederationAdmin/FederationDashboard').then(m => ({ default: m.FederationDashboard })));
const SuperAdminDashboard = React.lazy(() => import('./components/SuperAdmin/SuperAdminDashboard').then(m => ({ default: m.SuperAdminDashboard })));
const ComplaintsView = React.lazy(() => import('./components/Admin/ComplaintsView').then(m => ({ default: m.ComplaintsView })));
const ReportsView = React.lazy(() => import('./components/Admin/ReportsView').then(m => ({ default: m.ReportsView })));
import { BookingModal } from './components/Customer/BookingModal';
import { EmergencyBooking } from './components/Customer/EmergencyBooking';
import { PaymentModal } from './components/Payment/PaymentModal';
import { InvoiceModal } from './components/Payment/InvoiceModal';
import { AuthModal } from './components/Auth/AuthModal';
import { RatingModal } from './components/Customer/RatingModal';
import { LanguageSelectModal } from './components/Common/LanguageSelectModal';

const ADMIN_ROLES = ['society_admin', 'federation_admin', 'super_admin'];

const RouteLoader = () => (
  <div className="flex items-center justify-center py-20 text-slate-400">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
  </div>
);

const TAB_TO_PATH = {
  home: '/',
  bookings: '/bookings',
  account: '/account',
  complaints: '/admin/complaints',
  reports: '/admin/reports'
};

const pathToTab = (pathname) => {
  if (pathname.startsWith('/bookings')) return 'bookings';
  if (pathname.startsWith('/account')) return 'account';
  if (pathname.startsWith('/admin/complaints')) return 'complaints';
  if (pathname.startsWith('/admin/reports')) return 'reports';
  return 'home';
};

const HomeWorkspace = ({ setActiveTab }) => {
  const { isAuthenticated, user } = useAuth();
  if (!isAuthenticated) return <LandingPage setActiveTab={setActiveTab} />;
  if (user?.role === 'worker') return <WorkerDashboard />;
  if (ADMIN_ROLES.includes(user?.role)) {
    return (
      <React.Suspense fallback={<RouteLoader />}>
        {user.role === 'society_admin' && <SocietyDashboard />}
        {user.role === 'federation_admin' && <FederationDashboard />}
        {user.role === 'super_admin' && <SuperAdminDashboard />}
      </React.Suspense>
    );
  }
  return <CustomerDashboard setActiveTab={setActiveTab} />;
};

const ProtectedRoute = ({ allowedRoles, children }) => {
  const { isAuthenticated, user } = useAuth();
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (allowedRoles && !allowedRoles.includes(user?.role)) return <Navigate to="/" replace />;
  return children;
};

const AppShell = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const activeTab = pathToTab(location.pathname);

  const setActiveTab = useCallback((tab) => {
    const target = TAB_TO_PATH[tab] || '/';
    if (location.pathname !== target) {
      navigate(target);
    }
  }, [navigate, location.pathname]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans flex flex-col antialiased selection:bg-teal-500 selection:text-white">
      {/* STICKY TOP WEB NAVBAR */}
      <WebNavbar activeTab={activeTab} setActiveTab={setActiveTab} />

      {/* SPACIOUS DESKTOP MAIN WORKSPACE */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <Routes>
          <Route path="/" element={<HomeWorkspace setActiveTab={setActiveTab} />} />
          <Route
            path="/bookings"
            element={
              <ProtectedRoute allowedRoles={['customer', 'worker']}>
                <BookingsPage setActiveTab={setActiveTab} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/account"
            element={
              <ProtectedRoute>
                <AccountPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/complaints"
            element={
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <React.Suspense fallback={<RouteLoader />}>
                  <ComplaintsView />
                </React.Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/reports"
            element={
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <React.Suspense fallback={<RouteLoader />}>
                  <ReportsView />
                </React.Suspense>
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {/* COMPREHENSIVE WEB FOOTER */}
      <WebFooter setActiveTab={setActiveTab} />

      {/* FLOATING TOAST NOTIFICATIONS */}
      <ToastNotifications />

      {/* GLOBAL DESKTOP MODALS */}
      <BookingModal />
      <EmergencyBooking />
      <PaymentModal />
      <InvoiceModal />
      <AuthModal setActiveTab={setActiveTab} />
      <RatingModal />
      <LanguageSelectModal />
    </div>
  );
};

// Floating Toast Notification Renderer
const ToastNotifications = () => {
  const { notifications } = useApp();
  if (!notifications || notifications.length === 0) return null;

  return (
    <div className="fixed top-20 right-4 sm:right-6 z-[100] flex flex-col gap-2.5 w-[90%] max-w-sm pointer-events-none">
      {notifications.map((n) => (
        <div
          key={n.id}
          className={`p-3.5 rounded-2xl shadow-2xl border flex items-center gap-3 backdrop-blur-xl animate-fadeIn pointer-events-auto ${
            n.type === 'success'
              ? 'bg-emerald-50/95 text-emerald-900 border-emerald-300'
              : n.type === 'error'
              ? 'bg-red-50/95 text-red-900 border-red-300'
              : 'bg-slate-50/95 text-slate-900 border-slate-300'
          }`}
        >
          {n.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : n.type === 'error' ? (
            <XCircle className="w-5 h-5 text-red-600 shrink-0" />
          ) : (
            <Info className="w-5 h-5 text-blue-600 shrink-0" />
          )}
          <span className="text-xs font-bold leading-snug">{n.message}</span>
        </div>
      ))}
    </div>
  );
};

export function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <AppProvider>
          <BrowserRouter>
            <AppShell />
          </BrowserRouter>
        </AppProvider>
      </AuthProvider>
    </LanguageProvider>
  );
}

export default App;
