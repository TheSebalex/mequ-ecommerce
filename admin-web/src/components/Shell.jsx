// Estructura del panel (barra lateral + cabecera), con el mismo sistema visual del panel del menú digital.
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { cx } from './ui.jsx';

const NAV = [
  { to: '/', key: 'dashboard', label: 'Inicio', icon: 'pi-home', end: true },
  { to: '/productos', key: 'products', label: 'Productos', icon: 'pi-box', perm: 'catalog.read' },
  { to: '/inventario', key: 'inventory', label: 'Inventario', icon: 'pi-sitemap', perm: 'inventory.read' },
  { to: '/pedidos', key: 'orders', label: 'Pedidos', icon: 'pi-shopping-cart', perm: 'orders.read' },
  { to: '/clientes', key: 'customers', label: 'Clientes', icon: 'pi-users', perm: 'customers.read' },
  { to: '/tienda', key: 'store', label: 'Tienda online', icon: 'pi-palette', perm: 'storefront.write' },
  { to: '/dominios', key: 'domains', label: 'Dominios', icon: 'pi-globe', perm: 'settings.write' },
  { to: '/suscripcion', key: 'billing', label: 'Suscripción', icon: 'pi-credit-card', owner: true },
  { to: '/configuracion', key: 'settings', label: 'Configuración', icon: 'pi-cog', perm: 'settings.read' },
];

const SubscriptionBadge = ({ sub }) => {
  if (!sub) return null;
  const tone = sub.status === 'trialing' ? 'bg-principal/15 text-teal-ink' : sub.status === 'active' ? 'bg-ok/15 text-teal-ink' : 'bg-danger/15 text-danger';
  const label = sub.status === 'trialing' ? `Prueba · ${sub.daysLeft} d` : sub.status === 'active' ? sub.planName : sub.status === 'past_due' ? 'Pago pendiente' : 'Vencida';
  return <span className={cx('rounded-full px-3 py-1 text-xs font-semibold', tone)}>{label}</span>;
};

export default function Shell({ tour = false, children }) {
  const { me, logout, can } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(tour);
  useEffect(() => setOpen(tour), [tour]);
  const items = NAV.filter((n) => tour || ((!n.perm || can(n.perm)) && (!n.owner || me.isOwner)));

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <aside className={cx('fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-card transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-16 items-center gap-2 border-b border-line px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-principal font-display text-white">{me.tenant.name.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0">
            <p className="truncate font-display text-sm leading-tight">{me.tenant.name}</p>
            <p className="truncate text-xs text-muted">{me.tenant.slug}</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {items.map((n) => (
            <NavLink
              key={n.key}
              to={tour ? '#' : n.to}
              end={n.end}
              data-tour={`nav-${n.key}`}
              onClick={(e) => (tour ? e.preventDefault() : setOpen(false))}
              className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive && !tour ? 'bg-principal/15 text-teal-ink' : 'text-muted hover:bg-ink/5 hover:text-ink')}
            >
              <span className={cx('pi', n.icon)} />
              {n.label}
            </NavLink>
          ))}
          {!tour && me.user.platformAdmin ? (
            <NavLink to="/plataforma" className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium', isActive ? 'bg-pink-ink/10 text-pink-ink' : 'text-muted hover:bg-ink/5')}>
              <span className="pi pi-shield" /> Plataforma
            </NavLink>
          ) : null}
        </nav>
        <div className="border-t border-line p-3 text-xs text-muted">
          <p className="truncate">{me.user.fullName}</p>
          <button type="button" className="mt-1 font-semibold text-teal-ink hover:underline" onClick={() => { logout(); navigate('/ingresar'); }}>Cerrar sesión</button>
        </div>
      </aside>

      {open && !tour ? <div className="fixed inset-0 z-30 bg-night/50 lg:hidden" onClick={() => setOpen(false)} /> : null}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-card/90 px-4 backdrop-blur sm:px-6">
          <button type="button" className="rounded-xl p-2 text-muted hover:bg-ink/5 lg:hidden" aria-label="Menú" onClick={() => setOpen((v) => !v)}>
            <span className="pi pi-bars" />
          </button>
          <div className="hidden min-w-0 flex-1 lg:block" />
          <div className="flex items-center gap-3">
            {me.tenant.storeUrl ? (
              <a href={me.tenant.storeUrl} target="_blank" rel="noopener noreferrer" className="hidden items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-medium text-muted hover:text-ink sm:inline-flex">
                <span className="pi pi-external-link text-[11px]" /> Ver mi tienda
              </a>
            ) : null}
            <SubscriptionBadge sub={me.subscription} />
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">{children ?? <Outlet />}</main>
      </div>
    </div>
  );
}
