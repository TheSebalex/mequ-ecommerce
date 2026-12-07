import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Footer, Navbar, formatMoney } from '@ecom/storefront-blocks';
import { Offline, Shell } from '../components/Shell.jsx';
import { newRef } from '../lib/ref.js';
import { useCart } from '../lib/cart.js';
import { loadLayout } from '../lib/layout.js';
import { withStore } from '../lib/store.js';

export const getServerSideProps = withStore(async ({ store, ctx }) => ({ props: { layout: await loadLayout(ctx, store) } }), { cache: 'private, no-store' });

const METHOD_LABEL = { pago_movil: 'Pago Móvil', bank_transfer: 'Transferencia', zelle: 'Zelle', cash: 'Efectivo', debit_card: 'Tarjeta', crypto: 'Cripto' };
const DETAIL_LABEL = { bank: 'Banco', phone: 'Teléfono', rif: 'RIF/Cédula', holder: 'Titular', email: 'Correo', account: 'Cuenta', instructions: 'Indicaciones' };

const Field = ({ label, children }) => (
  <label className="block text-sm font-medium">
    <span className="mb-1 block text-sf-muted">{label}</span>
    {children}
  </label>
);
const input = 'w-full rounded-sf border border-sf-text/20 bg-sf-bg px-3 py-2.5 text-sm outline-none focus:border-sf-primary';

function Form({ store }) {
  const cart = useCart();
  const [clientRef] = useState(newRef);
  const [f, setF] = useState({ name: '', phone: '', email: '', documentNumber: '', fulfillmentType: store.pickupPoints.length ? 'pickup' : 'shipping', pickupLocationId: store.pickupPoints[0]?.id ?? '', address: '', city: '', reference: '', paymentMethodId: store.paymentMethods[0]?.id ?? '', paymentReference: '', notes: '' });
  const [state, setState] = useState({ busy: false, error: null, done: null });
  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));
  const method = useMemo(() => store.paymentMethods.find((m) => m.id === f.paymentMethodId), [store.paymentMethods, f.paymentMethodId]);
  const rate = store.rates?.USD;

  if (state.done) {
    const d = state.done;
    return (
      <div className="mx-auto max-w-xl rounded-sf border border-sf-primary/30 bg-sf-primary-soft p-8 text-center">
        <p className="text-5xl">✅</p>
        <h2 className="mt-3 font-sf-heading text-2xl font-bold">¡Pedido #{d.number} recibido!</h2>
        <p className="mt-2 text-sm text-sf-muted">Total: <strong>{formatMoney(d.total, d.currency)}</strong>{d.totalVes ? ` (${formatMoney(d.totalVes, 'VES')})` : ''}</p>
        <p className="mt-3 text-sm">
          {d.paymentStatus === 'pending_verification'
            ? `Estamos verificando tu pago. Reservamos tu pedido por ${d.reservedMinutes} minutos.`
            : `Tu pedido está reservado por ${d.reservedMinutes} minutos. Realiza el pago y avísanos con la referencia para confirmarlo.`}
        </p>
        <Link href={`/pedido/${d.number}`} className="mt-6 inline-block rounded-sf bg-sf-primary px-5 py-2.5 text-sm font-semibold text-sf-on-primary">Seguir mi pedido</Link>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, error: null, done: null });
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientRef,
          items: cart.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
          customer: { name: f.name, phone: f.phone, email: f.email || undefined, documentNumber: f.documentNumber || undefined },
          fulfillmentType: f.fulfillmentType,
          pickupLocationId: f.fulfillmentType === 'pickup' ? f.pickupLocationId : undefined,
          shippingAddress: f.fulfillmentType !== 'pickup' ? { line: f.address, city: f.city, reference: f.reference } : undefined,
          paymentMethodId: f.paymentMethodId || undefined,
          paymentReference: f.paymentReference || undefined,
          notes: f.notes || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No pudimos crear tu pedido.');
      cart.clear();
      setState({ busy: false, error: null, done: data });
    } catch (err) {
      setState({ busy: false, error: err.message, done: null });
    }
  };

  if (!cart.items.length) {
    return <p className="rounded-sf border border-dashed border-sf-text/20 p-12 text-center text-sf-muted">Tu carrito está vacío. <Link className="font-semibold text-sf-primary underline" href="/productos">Ver productos</Link></p>;
  }

  return (
    <form onSubmit={submit} className="grid gap-8 lg:grid-cols-3">
      <div className="space-y-8 lg:col-span-2">
        <section className="space-y-4 rounded-sf border border-sf-text/10 p-6">
          <h2 className="font-sf-heading text-lg font-bold">Tus datos</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre y apellido"><input required minLength={2} className={input} value={f.name} onChange={set('name')} autoComplete="name" /></Field>
            <Field label="Teléfono / WhatsApp"><input required minLength={7} inputMode="tel" className={input} value={f.phone} onChange={set('phone')} autoComplete="tel" /></Field>
            <Field label="Cédula o RIF (opcional)"><input className={input} value={f.documentNumber} onChange={set('documentNumber')} /></Field>
            <Field label="Correo (opcional)"><input type="email" className={input} value={f.email} onChange={set('email')} autoComplete="email" /></Field>
          </div>
        </section>

        <section className="space-y-4 rounded-sf border border-sf-text/10 p-6">
          <h2 className="font-sf-heading text-lg font-bold">Entrega</h2>
          <div className="flex flex-wrap gap-2">
            {[['pickup', 'Retiro en tienda'], ['local_delivery', 'Delivery'], ['shipping', 'Envío nacional']].map(([v, l]) => (
              <button key={v} type="button" onClick={() => setF((c) => ({ ...c, fulfillmentType: v }))} className={`rounded-full border px-4 py-2 text-sm ${f.fulfillmentType === v ? 'border-sf-primary bg-sf-primary-soft font-semibold' : 'border-sf-text/15'}`}>{l}</button>
            ))}
          </div>
          {f.fulfillmentType === 'pickup' ? (
            <Field label="Tienda donde retiras">
              <select className={input} value={f.pickupLocationId} onChange={set('pickupLocationId')}>
                {store.pickupPoints.map((p) => <option key={p.id} value={p.id}>{p.name}{p.address ? ` — ${p.address}` : ''}</option>)}
              </select>
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Dirección"><input required minLength={5} className={input} value={f.address} onChange={set('address')} /></Field></div>
              <Field label="Ciudad"><input className={input} value={f.city} onChange={set('city')} /></Field>
              <Field label="Punto de referencia"><input className={input} value={f.reference} onChange={set('reference')} placeholder="Frente a la panadería…" /></Field>
            </div>
          )}
        </section>

        <section className="space-y-4 rounded-sf border border-sf-text/10 p-6">
          <h2 className="font-sf-heading text-lg font-bold">Pago</h2>
          <Field label="Método de pago">
            <select className={input} value={f.paymentMethodId} onChange={set('paymentMethodId')}>
              {store.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.currency})</option>)}
            </select>
          </Field>
          {method && Object.keys(method.details).length ? (
            <dl className="grid gap-1 rounded-sf bg-sf-surface p-4 text-sm">
              {Object.entries(method.details).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-sf-muted">{DETAIL_LABEL[k] ?? k}</dt><dd className="font-semibold">{v}</dd></div>)}
            </dl>
          ) : null}
          {method ? <Field label={`Referencia del ${METHOD_LABEL[method.type] ?? 'pago'} (si ya pagaste)`}><input className={input} value={f.paymentReference} onChange={set('paymentReference')} /></Field> : null}
          <Field label="Notas del pedido (opcional)"><textarea rows={2} className={input} value={f.notes} onChange={set('notes')} /></Field>
        </section>
      </div>

      <aside className="h-fit space-y-3 rounded-sf border border-sf-text/10 p-6">
        <h2 className="font-sf-heading text-lg font-bold">Tu pedido</h2>
        <ul className="space-y-1 text-sm">
          {cart.items.map((i) => <li key={i.variantId} className="flex justify-between gap-3"><span className="line-clamp-1">{i.quantity} × {i.name}</span><span>{formatMoney(i.price * i.quantity, store.currency)}</span></li>)}
        </ul>
        <p className="flex justify-between border-t border-sf-text/10 pt-3 text-base font-bold"><span>Total</span><span>{formatMoney(cart.subtotal, store.currency)}</span></p>
        {store.showVes && rate && store.currency === 'USD' ? <p className="text-right text-sm text-sf-muted">≈ {formatMoney(cart.subtotal * rate, 'VES')} · BCV {new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2 }).format(rate)}</p> : null}
        {state.error ? <p role="alert" className="rounded-sf bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
        <button disabled={state.busy} className="w-full rounded-sf bg-sf-primary py-3 text-sm font-bold text-sf-on-primary transition hover:opacity-90 disabled:opacity-60">{state.busy ? 'Enviando…' : 'Confirmar pedido'}</button>
      </aside>
    </form>
  );
}

export default function Checkout({ store, offline, layout }) {
  if (offline || !store) return <Offline />;
  return (
    <Shell store={store} seo={{ title: `Finalizar pedido — ${store.tenant.name}`, noindex: true }}>
      <Navbar {...layout.navbar} />
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <h1 className="mb-6 font-sf-heading text-3xl font-bold">Finalizar pedido</h1>
        {store.settings.mode === 'ecommerce' ? <Form store={store} /> : <p className="text-sf-muted">Esta tienda toma pedidos por WhatsApp.</p>}
      </main>
      <Footer {...layout.footer} />
    </Shell>
  );
}
