import { useState } from 'react';
import { Footer, Navbar, ProductCard, formatMoney, whatsappUrl } from '@ecom/storefront-blocks';
import { Offline, Shell } from '../../components/Shell.jsx';
import { ApiError, apiGet } from '../../lib/api.js';
import { useCart } from '../../lib/cart.js';
import { loadLayout } from '../../lib/layout.js';
import { withStore } from '../../lib/store.js';

export const getServerSideProps = withStore(async ({ store, ctx }) => {
  try {
    const product = await apiGet(`/public/products/${encodeURIComponent(ctx.params.slug)}`, ctx.req, ctx.query);
    return { props: { product, layout: await loadLayout(ctx, store) } };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { notFound: true };
    throw error;
  }
});

function Buy({ product, store }) {
  const cart = useCart();
  const [qty, setQty] = useState(1);
  const [done, setDone] = useState(false);
  const out = product.available !== null && product.available <= 0;
  if (store.settings.mode === 'ecommerce') {
    if (out) return <p className="mt-6 rounded-sf bg-sf-surface px-4 py-3 text-sm font-semibold text-sf-accent">Agotado por ahora</p>;
    return (
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-sf border border-sf-text/20">
          <button type="button" className="h-11 w-11 text-lg" aria-label="Menos" onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
          <span className="w-10 text-center font-semibold">{qty}</span>
          <button type="button" className="h-11 w-11 text-lg" aria-label="Más" onClick={() => setQty((q) => Math.min(product.available ?? 99, q + 1))}>+</button>
        </div>
        <button type="button" onClick={() => { cart.add(product, qty); setDone(true); }} className="h-11 rounded-sf bg-sf-primary px-6 text-sm font-bold text-sf-on-primary transition hover:opacity-90">Agregar al carrito</button>
        {done ? <a href="/carrito" className="text-sm font-semibold text-sf-primary underline">Ver carrito</a> : null}
      </div>
    );
  }
  const wa = whatsappUrl(store.settings.whatsappNumber, `Hola, me interesa: ${product.name} (${formatMoney(product.price, store.currency)})`);
  return wa ? <a href={wa} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex h-11 items-center rounded-full bg-[#25D366] px-6 text-sm font-bold text-white">Consultar por WhatsApp</a> : null;
}

export default function Producto({ store, offline, product, layout }) {
  const [active, setActive] = useState(0);
  if (offline || !store) return <Offline />;
  const images = product.images.length ? product.images : product.imageUrl ? [{ url: product.imageUrl, alt: product.name }] : [];
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product', name: product.name, description: product.description || product.shortDescription || undefined, sku: product.sku || undefined, image: images.map((i) => i.url),
    offers: { '@type': 'Offer', priceCurrency: store.currency, price: product.price, availability: product.available !== null && product.available <= 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock' },
  };
  return (
    <Shell store={store} seo={{ title: `${product.name} — ${store.tenant.name}`, description: product.shortDescription || product.description?.slice(0, 160) }}>
      {/* Los datos estructurados se serializan escapando "<" para que el contenido del comerciante no cierre el <script>. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <Navbar {...layout.navbar} />
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="grid gap-10 md:grid-cols-2">
          <div>
            <div className="aspect-square overflow-hidden rounded-sf bg-sf-surface">
              {images[active] ? <img src={images[active].url} alt={images[active].alt || product.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-6xl opacity-30">📦</div>}
            </div>
            {images.length > 1 ? (
              <div className="mt-3 flex gap-2">
                {images.map((im, i) => (
                  <button key={i} type="button" onClick={() => setActive(i)} className={`h-16 w-16 overflow-hidden rounded-sf border-2 ${i === active ? 'border-sf-primary' : 'border-transparent'}`}><img src={im.url} alt="" className="h-full w-full object-cover" /></button>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <h1 className="font-sf-heading text-3xl font-bold">{product.name}</h1>
            {product.sku ? <p className="mt-1 text-xs text-sf-muted">SKU {product.sku}</p> : null}
            <p className="mt-4 text-3xl font-extrabold">{formatMoney(product.price, store.currency)}</p>
            {store.showVes && product.priceVes ? <p className="text-sm text-sf-muted">{formatMoney(product.priceVes, 'VES')} · tasa BCV del día</p> : null}
            {product.shortDescription ? <p className="mt-4 text-sf-muted">{product.shortDescription}</p> : null}
            <Buy product={product} store={store} />
            {product.description ? <div className="mt-8 space-y-3 border-t border-sf-text/10 pt-6 text-sm leading-relaxed text-sf-muted">{product.description.split(/\n+/).map((p, i) => <p key={i}>{p}</p>)}</div> : null}
          </div>
        </div>
        {product.related.length ? (
          <section className="mt-16">
            <h2 className="mb-4 font-sf-heading text-2xl font-bold">También te puede gustar</h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {product.related.map((p) => <ProductCard key={p.variantId} product={p} currency={store.currency} showVes={store.showVes} showAddToCart={store.settings.mode === 'ecommerce'} />)}
            </div>
          </section>
        ) : null}
      </main>
      <Footer {...layout.footer} />
    </Shell>
  );
}
