import { useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import Shell from './components/Shell.jsx';
import { useAuth } from './lib/auth.jsx';
import Billing from './pages/Billing.jsx';
import BlockStudio from './pages/blocks/BlockStudio.jsx';
import BlocksList from './pages/blocks/BlocksList.jsx';
import Customers from './pages/Customers.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Domains from './pages/Domains.jsx';
import PageEditor from './pages/Editor.jsx';
import Inventory from './pages/Inventory.jsx';
import Orders from './pages/Orders.jsx';
import Platform from './pages/Platform.jsx';
import Products from './pages/Products.jsx';
import Settings from './pages/Settings.jsx';
import Store from './pages/Store.jsx';
import Login from './pages/auth/Login.jsx';
import { ForgotPassword, ResetPassword, VerifyEmail } from './pages/auth/Recovery.jsx';
import Register from './pages/auth/Register.jsx';
import Onboarding from './pages/onboarding/Onboarding.jsx';
import TourRunner from './tour/TourRunner.jsx';

const Splash = () => <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-muted">Cargando…</div>;

/** Exige sesión. El recorrido de registro se atiende en /bienvenida: mientras no esté completo, nada más abre. */
function RequireAuth() {
  const { status, me } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // El API avisa (403 ONBOARDING_REQUIRED / 402 SUBSCRIPTION_REQUIRED) aunque la llamada viniera de cualquier pantalla.
  useEffect(() => {
    const onboarding = () => navigate('/bienvenida', { replace: true });
    const billing = () => navigate('/suscripcion', { replace: true });
    window.addEventListener('commerce:onboarding-required', onboarding);
    window.addEventListener('commerce:subscription-required', billing);
    return () => {
      window.removeEventListener('commerce:onboarding-required', onboarding);
      window.removeEventListener('commerce:subscription-required', billing);
    };
  }, [navigate]);

  if (status === 'loading') return <Splash />;
  if (status === 'error') return <div className="flex min-h-screen items-center justify-center p-6 text-center text-sm text-muted">No pudimos contactar al servidor. Revisa tu conexión y recarga la página.</div>;
  if (status !== 'ready' || !me) return <Navigate to="/ingresar" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

function RequireOnboarded() {
  const { me } = useAuth();
  if (!me.onboarding.completed) return <Navigate to="/bienvenida" replace />;
  return <Outlet />;
}

function PanelLayout() {
  const { me } = useAuth();
  const location = useLocation();
  // Suscripción vencida: el panel queda limitado a Suscripción (la API responde 402 en el resto).
  if (!me.subscription.usable && location.pathname !== '/suscripcion') return <Navigate to="/suscripcion" replace />;
  return <Shell />;
}

const RequirePlatform = () => {
  const { me } = useAuth();
  return me.user.platformAdmin ? <Outlet /> : <Navigate to="/" replace />;
};

export default function App() {
  return (
    <Routes>
      <Route path="/ingresar" element={<Login />} />
      <Route path="/registro" element={<Register />} />
      <Route path="/recuperar" element={<ForgotPassword />} />
      <Route path="/restablecer" element={<ResetPassword />} />
      <Route path="/verificar-correo" element={<VerifyEmail />} />

      <Route element={<RequireAuth />}>
        {/* Recorrido obligatorio (sin el panel completo) */}
        <Route path="/bienvenida" element={<Onboarding />} />
        <Route path="/bienvenida/recorrido" element={<TourRunner />} />

        <Route element={<RequireOnboarded />}>
          <Route path="/tienda/editor/:id" element={<PageEditor />} />
          <Route element={<PanelLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="/productos" element={<Products />} />
            <Route path="/inventario" element={<Inventory />} />
            <Route path="/pedidos" element={<Orders />} />
            <Route path="/clientes" element={<Customers />} />
            <Route path="/tienda" element={<Store />} />
            <Route path="/tienda/bloques" element={<BlocksList />} />
            <Route path="/tienda/bloques/nuevo" element={<BlockStudio />} />
            <Route path="/tienda/bloques/predeterminado/:name" element={<BlockStudio key="o" />} />
            <Route path="/tienda/bloques/:key" element={<BlockStudio />} />
            <Route path="/dominios" element={<Domains />} />
            <Route path="/suscripcion" element={<Billing />} />
            <Route path="/configuracion" element={<Settings />} />
            <Route element={<RequirePlatform />}>
              <Route path="/plataforma" element={<Platform />} />
            </Route>
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
