// Recorrido obligatorio sobre un panel de demostración. No se puede cerrar: el único camino es llegar al último
// paso y terminarlo, momento en que se avisa a la API (POST /onboarding/tour/complete) y se libera el panel.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { driver } from 'driver.js';
import Shell from '../components/Shell.jsx';
import { Card, PageHeader, Stat } from '../components/ui.jsx';
import { api, errorMessage } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { waitForElement } from '../lib/waitForElement.js';
import { TOUR_STEPS } from './tour.config.js';

const DemoDashboard = () => (
  <div>
    <div data-tour="tour-hero">
      <PageHeader title="Tu panel de control" subtitle="Así se verá tu negocio cuando empieces a vender." />
    </div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Ventas (14 días)" value="$ 1.250,00" hint="Bs. 1.104.245,38" />
      <Stat label="Pedidos" value="86" hint="12 abiertos" />
      <Stat label="Ticket promedio" value="$ 14,53" />
      <Stat label="Pagos por verificar" value="3" tone="warn" />
    </div>
    <div className="mt-6 grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Ventas por día"><div className="h-48 rounded-xl bg-gradient-to-t from-principal/20 to-transparent" /></Card>
      <Card title="Más vendidos">
        <ul className="space-y-2 text-sm text-muted">
          <li>Reina Pepiada · 120</li>
          <li>Pabellón · 87</li>
          <li>Cachapa · 64</li>
        </ul>
      </Card>
    </div>
    <Card className="mt-6" title="Tus apps" data-tour="tour-apps">
      <div className="grid gap-3 sm:grid-cols-3">
        {[['pi-mobile', 'POS móvil', 'Factura desde tu teléfono'], ['pi-desktop', 'POS de escritorio', 'Caja con impresora y modo sin conexión'], ['pi-chart-line', 'App administrativa', 'Tu negocio en el bolsillo']].map(([icon, t, d]) => (
          <div key={t} className="flex items-start gap-3 rounded-xl border border-line p-4">
            <span className={`pi ${icon} text-xl text-teal-ink`} />
            <div><p className="text-sm font-semibold">{t}</p><p className="text-xs text-muted">{d}</p></div>
          </div>
        ))}
      </div>
    </Card>
  </div>
);

export default function TourRunner() {
  const { setOnboarding, refresh } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    let instance = null;
    const abort = new AbortController();

    (async () => {
      // Solo se resaltan los pasos cuyo ancla existe (en pantallas chicas algún ancla puede no estar visible).
      const steps = [];
      for (const s of TOUR_STEPS) {
        const el = await waitForElement(s.selector, { timeout: 1500, signal: abort.signal });
        if (el) steps.push({ element: s.selector, popover: { title: s.title, description: s.description, side: s.side, align: 'start' } });
      }
      if (abort.signal.aborted) return;
      instance = driver({
        showProgress: true,
        allowClose: false,
        overlayClickBehavior: () => {},
        disableActiveInteraction: true,
        nextBtnText: 'Siguiente',
        prevBtnText: 'Atrás',
        doneBtnText: 'Terminar y empezar',
        progressText: '{{current}} de {{total}}',
        steps,
        // Con allowClose:false solo llega aquí desde el botón «Terminar» del último paso.
        onDestroyStarted: async () => {
          if (instance.hasNextStep()) return; // intento de cerrar a mitad de camino: se ignora
          instance.destroy();
          setFinishing(true);
          try {
            const summary = await api.post('/onboarding/tour/complete');
            setOnboarding(summary);
            await refresh();
            navigate('/', { replace: true });
          } catch (e) {
            setFinishing(false);
            setError(errorMessage(e));
          }
        },
      });
      instance.drive();
    })();

    return () => {
      abort.abort();
      instance?.destroy();
    };
  }, [navigate, refresh, setOnboarding]);

  return (
    <Shell tour>
      <DemoDashboard />
      {finishing ? <p className="mt-4 text-sm text-muted">Guardando…</p> : null}
      {error ? (
        <div role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger">
          {error} <button className="font-semibold underline" onClick={() => window.location.reload()}>Reintentar el recorrido</button>
        </div>
      ) : null}
    </Shell>
  );
}
