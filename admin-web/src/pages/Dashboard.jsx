import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Chart, registerables } from 'chart.js';
import { Card, CHANNEL, Empty, ErrorNote, PageHeader, Stat, money, useAsync } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

Chart.register(...registerables);

function SalesChart({ points }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return undefined;
    const css = getComputedStyle(document.documentElement);
    const teal = `rgb(${css.getPropertyValue('--c-principal').trim() || '30 186 162'})`;
    const muted = `rgb(${css.getPropertyValue('--c-muted').trim() || '85 97 94'})`;
    const chart = new Chart(ref.current, {
      type: 'bar',
      data: { labels: points.map((p) => new Date(p.day).toLocaleDateString('es-VE', { day: '2-digit', month: 'short' })), datasets: [{ label: 'Ventas (USD)', data: points.map((p) => p.revenue), backgroundColor: teal, borderRadius: 8 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: muted }, grid: { display: false } }, y: { ticks: { color: muted }, beginAtZero: true } } },
    });
    return () => chart.destroy();
  }, [points]);
  return <div className="h-64"><canvas ref={ref} aria-label="Ventas por día" /></div>;
}

export default function Dashboard() {
  const { me } = useAuth();
  const { data, loading, error, reload } = useAsync(() => api.get('/admin/dashboard?days=14'), []);
  const sub = me.subscription;
  const rate = data?.rates?.USD;
  return (
    <div data-tour-page="dashboard">
      <PageHeader title={`Hola, ${me.user.fullName.split(' ')[0]}`} subtitle={`Resumen de ${me.tenant.name} · últimos 14 días`} />
      {sub.status === 'trialing' ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-principal/30 bg-principal/10 px-5 py-4 text-sm">
          <span>Estás en tu <strong>prueba gratis</strong>: te quedan <strong>{sub.daysLeft} días</strong> del plan {sub.planName}.</span>
          <Link to="/suscripcion" className="font-semibold text-teal-ink hover:underline">Elegir plan</Link>
        </div>
      ) : null}
      {sub.status === 'past_due' ? (
        <div className="mb-6 rounded-2xl border border-danger/30 bg-danger/10 px-5 py-4 text-sm text-danger">Tu suscripción venció. <Link to="/suscripcion" className="font-semibold underline">Registra tu pago</Link> para evitar que se suspenda tu tienda.</div>
      ) : null}
      <ErrorNote error={error} onRetry={reload} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ventas" value={money(data?.totals.revenue)} hint={rate ? money(data.totals.revenue * rate, 'VES') : undefined} />
        <Stat label="Pedidos" value={data?.totals.orders ?? '—'} hint={`${data?.totals.openOrders ?? 0} abiertos`} />
        <Stat label="Ticket promedio" value={money(data?.totals.avgTicket)} />
        <Stat label="Pagos por verificar" value={data?.totals.pendingPayments ?? '—'} tone={data?.totals.pendingPayments ? 'warn' : undefined} hint={data?.unmatchedBankCredits ? `${data.unmatchedBankCredits} depósitos sin conciliar` : undefined} />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Ventas por día" subtitle="Dólares, pedidos no cancelados">
          {loading && !data ? <p className="py-16 text-center text-sm text-muted">Cargando…</p> : data?.byDay.length ? <SalesChart points={data.byDay} /> : <Empty icon="pi-chart-bar" title="Aún no hay ventas">Cuando vendas desde la tienda o el punto de venta, verás aquí el movimiento.</Empty>}
        </Card>
        <Card title="Tasa del día">
          {rate ? (
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between"><dt className="text-muted">1 USD</dt><dd className="font-display text-lg">Bs. {new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2 }).format(rate)}</dd></div>
              {data.rates.EUR ? <div className="flex justify-between"><dt className="text-muted">1 EUR</dt><dd className="font-display text-lg">Bs. {new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2 }).format(data.rates.EUR)}</dd></div> : null}
              <p className="text-xs text-muted">Fuente: {me.tenant.rateSource === 'custom' ? 'tasa propia' : 'Banco Central de Venezuela'}.</p>
            </dl>
          ) : <p className="text-sm text-muted">Sin tasa disponible.</p>}
        </Card>
        <Card title="Más vendidos">
          {data?.topProducts.length ? <ul className="divide-y divide-line text-sm">{data.topProducts.map((p) => <li key={p.name} className="flex justify-between py-2"><span className="truncate pr-3">{p.name}</span><span className="text-muted">{p.quantity} · {money(p.revenue)}</span></li>)}</ul> : <Empty title="Sin datos" />}
        </Card>
        <Card title="Por canal">
          {data?.byChannel.length ? <ul className="divide-y divide-line text-sm">{data.byChannel.map((c) => <li key={c.channel} className="flex justify-between py-2"><span>{CHANNEL[c.channel] ?? c.channel}</span><span className="text-muted">{c.orders} · {money(c.revenue)}</span></li>)}</ul> : <Empty title="Sin datos" />}
        </Card>
        <Card title="Reposición" subtitle="Productos bajo el mínimo">
          {data?.lowStock.length ? <ul className="divide-y divide-line text-sm">{data.lowStock.map((l, i) => <li key={i} className="flex justify-between py-2"><span className="truncate pr-3">{l.product} <span className="text-muted">· {l.location}</span></span><span className="font-semibold text-pink-ink">{l.available}</span></li>)}</ul> : <Empty icon="pi-check-circle" title="Todo en orden" />}
        </Card>
      </div>
    </div>
  );
}
