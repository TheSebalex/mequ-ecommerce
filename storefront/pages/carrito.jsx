import Link from 'next/link';
import { Footer, Navbar, formatMoney } from '@ecom/storefront-blocks';
import { Offline, Shell } from '../components/Shell.jsx';
import { useCart } from '../lib/cart.js';
import { loadLayout } from '../lib/layout.js';
import { withStore } from '../lib/store.js';

export const getServerSideProps = withStore(async ({ store, ctx }) => ({ props: { layout: await loadLayout(ctx, store) } }), { cache: 'private, no-store' });

function CartBody({ store }) {
  const cart = useCart();
  const rate = store.rates?.USD;
  if (!cart.items.length) {
    return (
      <div className="rounded-sf border border-dashed border-sf-text/20 p-12 text-center">
        <p className="text-5xl">🛒</p>
        <p className="mt-3 font-semibold">Tu carrito está vacío</p>
        <Link href="/productos" className="mt-4 inline-block rounded-sf bg-sf-primary px-5 py-2.5 text-sm font-semibold text-sf-on-primary">Ver productos</Link>
      </div>
    );
  }
  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <ul className="divide-y divide-sf-text/10 rounded-sf border border-sf-text/10 lg:col-span-2">
        {cart.items.map((i) => (
          <li key={i.variantId} className="flex items-center gap-4 p-4">
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-sf bg-sf-surface">{i.imageUrl ? <img src={i.imageUrl} alt="" className="h-full w-full object-cover" /> : null}</div>
            <div className="min-w-0 flex-1">
              <Link href={`/producto/${i.slug}`} className="line-clamp-1 font-semibold hover:text-sf-primary">{i.name}</Link>
              <p className="text-sm text-sf-muted">{formatMoney(i.price, store.currency)}</p>
            </div>
            <div className="flex items-center rounded-sf border border-sf-text/20">
              <button type="button" className="h-9 w-9" aria-label="Menos" onClick={() => cart.setQty(i.variantId, i.quantity - 1)}>−</button>
              <span className="w-8 text-center text-sm font-semibold">{i.quantity}</span>
              <button type="button" className="h-9 w-9" aria-label="Más" onClick={() => cart.setQty(i.variantId, i.quantity + 1)}>+</button>
            </div>
            <p className="w-24 text-right font-bold">{formatMoney(i.price * i.quantity, store.currency)}</p>
            <button type="button" aria-label="Quitar" className="text-sf-muted hover:text-sf-accent" onClick={() => cart.remove(i.variantId)}>✕</button>
          </li>
        ))}
      </ul>
      <aside className="h-fit rounded-sf border border-sf-text/10 p-6">
        <h2 className="font-sf-heading text-lg font-bold">Resumen</h2>
        <p className="mt-4 flex justify-between text-sm"><span>Total</span><strong className="text-lg">{formatMoney(cart.subtotal, store.currency)}</strong></p>
        {store.showVes && rate && store.currency === 'USD' ? <p className="text-right text-sm text-sf-muted">{formatMoney(cart.subtotal * rate, 'VES')}</p> : null}
        <p className="mt-3 text-xs text-sf-muted">El total final se confirma al pagar con la tasa BCV del día.</p>
        <Link href="/checkout" className="mt-5 block rounded-sf bg-sf-primary py-3 text-center text-sm font-bold text-sf-on-primary">Continuar con el pedido</Link>
      </aside>
    </div>
  );
}

export default function Carrito({ store, offline, layout }) {
  if (offline || !store) return <Offline />;
  return (
    <Shell store={store} seo={{ title: `Carrito — ${store.tenant.name}`, noindex: true }}>
      <Navbar {...layout.navbar} />
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <h1 className="mb-6 font-sf-heading text-3xl font-bold">Tu carrito</h1>
        {store.settings.mode === 'ecommerce' ? <CartBody store={store} /> : <p className="text-sf-muted">Esta tienda toma pedidos por WhatsApp.</p>}
      </main>
      <Footer {...layout.footer} />
    </Shell>
  );
}
