import { useState } from 'react';
import { Footer, Navbar, formatMoney } from '@ecom/storefront-blocks';
import { Offline, Shell } from '../../components/Shell.jsx';
import { loadLayout } from '../../lib/layout.js';
import { withStore } from '../../lib/store.js';

export const getServerSideProps = withStore(async ({ store, ctx }) => ({ props: { numero: String(ctx.params.numero).replace(/\D/g, ''), layout: await loadLayout(ctx, store) } }), { cache: 'private, no-store' });

const PAY = { unpaid: 'Pendiente de pago', pending_verification: 'Verificando tu pago', partial: 'Pago parcial', paid: 'Pagado', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial' };
const STATUS = { pending: 'Recibido', confirmed: 'Confirmado', preparing: 'En preparación', ready: 'Listo', out_for_delivery: 'En camino', completed: 'Entregado', cancelled: 'Cancelado' };

export default function Pedido({ store, offline, numero, layout }) {
  const [phone, setPhone] = useState('');
  const [state, setState] = useState({ busy: false, order: null, error: null });
  if (offline || !store) return <Offline />;
  const search = async (e) => {
    e.preventDefault();
    setState({ busy: true, order: null, error: null });
    const res = await fetch(`/api/track?number=${numero}&phone=${encodeURIComponent(phone)}`);
    const data = await res.json().catch(() => ({}));
    setState(res.ok ? { busy: false, order: data, error: null } : { busy: false, order: null, error: data.error || 'No encontramos ese pedido.' });
  };
  return (
    <Shell store={store} seo={{ title: `Pedido #${numero} — ${store.tenant.name}`, noindex: true }}>
      <Navbar {...layout.navbar} />
      <main className="mx-auto max-w-lg px-4 py-12">
        <h1 className="font-sf-heading text-3xl font-bold">Pedido #{numero}</h1>
        <form onSubmit={search} className="mt-6 space-y-3">
          <label className="block text-sm font-medium"><span className="mb-1 block text-sf-muted">Teléfono con el que hiciste el pedido</span>
            <input required minLength={7} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-sf border border-sf-text/20 bg-sf-bg px-3 py-2.5 text-sm" />
          </label>
          <button disabled={state.busy} className="w-full rounded-sf bg-sf-primary py-3 text-sm font-bold text-sf-on-primary disabled:opacity-60">{state.busy ? 'Buscando…' : 'Ver estado'}</button>
        </form>
        {state.error ? <p role="alert" className="mt-4 rounded-sf bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
        {state.order ? (
          <dl className="mt-6 space-y-2 rounded-sf border border-sf-text/10 p-5 text-sm">
            <div className="flex justify-between"><dt className="text-sf-muted">Estado</dt><dd className="font-bold">{STATUS[state.order.status] ?? state.order.status}</dd></div>
            <div className="flex justify-between"><dt className="text-sf-muted">Pago</dt><dd className="font-bold">{PAY[state.order.paymentStatus] ?? state.order.paymentStatus}</dd></div>
            <div className="flex justify-between"><dt className="text-sf-muted">Total</dt><dd className="font-bold">{formatMoney(state.order.total, state.order.currency)}</dd></div>
          </dl>
        ) : null}
      </main>
      <Footer {...layout.footer} />
    </Shell>
  );
}
