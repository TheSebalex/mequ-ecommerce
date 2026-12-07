import Link from 'next/link';
import { Footer, Navbar, ProductCard } from '@ecom/storefront-blocks';
import { Offline, Shell } from '../components/Shell.jsx';
import { apiGet } from '../lib/api.js';
import { loadLayout } from '../lib/layout.js';
import { withStore } from '../lib/store.js';

const PAGE = 24;

export const getServerSideProps = withStore(async ({ store, ctx }) => {
  const q = String(ctx.query.q ?? '').slice(0, 100);
  const categoria = String(ctx.query.categoria ?? '');
  const sort = ['new', 'price_asc', 'price_desc', 'name'].includes(ctx.query.sort) ? ctx.query.sort : 'new';
  const page = Math.max(1, Number(ctx.query.page) || 1);
  const result = await apiGet('/public/products', ctx.req, ctx.query, { q, category: categoria, sort, limit: PAGE, offset: (page - 1) * PAGE });
  return { props: { layout: await loadLayout(ctx, store), result, filters: { q, categoria, sort, page } } };
});

const href = (f, patch) => {
  const merged = { ...f, ...patch };
  const params = new URLSearchParams();
  if (merged.q) params.set('q', merged.q);
  if (merged.categoria) params.set('categoria', merged.categoria);
  if (merged.sort && merged.sort !== 'new') params.set('sort', merged.sort);
  if (merged.page > 1) params.set('page', merged.page);
  const s = params.toString();
  return `/productos${s ? `?${s}` : ''}`;
};

export default function Productos({ store, offline, layout, result, filters }) {
  if (offline || !store) return <Offline />;
  const pages = Math.max(1, Math.ceil(result.total / PAGE));
  const canBuy = store.settings.mode === 'ecommerce';
  return (
    <Shell store={store} seo={{ title: `Productos — ${store.tenant.name}`, description: `Catálogo de ${store.tenant.name}` }}>
      <Navbar {...layout.navbar} />
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="font-sf-heading text-3xl font-bold">Productos</h1>
          <form action="/productos" className="flex flex-wrap gap-2">
            <input name="q" defaultValue={filters.q} placeholder="Buscar…" className="rounded-sf border border-sf-text/20 bg-sf-bg px-3 py-2 text-sm" />
            {filters.categoria ? <input type="hidden" name="categoria" value={filters.categoria} /> : null}
            <select name="sort" defaultValue={filters.sort} className="rounded-sf border border-sf-text/20 bg-sf-bg px-3 py-2 text-sm">
              <option value="new">Más nuevos</option>
              <option value="price_asc">Precio: menor a mayor</option>
              <option value="price_desc">Precio: mayor a menor</option>
              <option value="name">Nombre</option>
            </select>
            <button className="rounded-sf bg-sf-primary px-4 py-2 text-sm font-semibold text-sf-on-primary">Buscar</button>
          </form>
        </div>
        {store.categories.length ? (
          <div className="mb-6 flex flex-wrap gap-2">
            <Link href={href(filters, { categoria: '', page: 1 })} className={`rounded-full border px-4 py-1.5 text-sm ${!filters.categoria ? 'border-sf-primary bg-sf-primary-soft font-semibold' : 'border-sf-text/15'}`}>Todos</Link>
            {store.categories.map((c) => (
              <Link key={c.id} href={href(filters, { categoria: c.slug, page: 1 })} className={`rounded-full border px-4 py-1.5 text-sm ${filters.categoria === c.slug ? 'border-sf-primary bg-sf-primary-soft font-semibold' : 'border-sf-text/15'}`}>{c.name}</Link>
            ))}
          </div>
        ) : null}
        {result.items.length ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {result.items.map((p) => <ProductCard key={p.variantId} product={p} currency={store.currency} showVes={store.showVes} showAddToCart={canBuy} />)}
          </div>
        ) : (
          <p className="rounded-sf border border-dashed border-sf-text/20 p-12 text-center text-sf-muted">No encontramos productos con esos filtros.</p>
        )}
        {pages > 1 ? (
          <nav className="mt-8 flex justify-center gap-2" aria-label="Paginación">
            {Array.from({ length: pages }, (_, i) => i + 1).slice(0, 12).map((n) => (
              <Link key={n} href={href(filters, { page: n })} className={`h-9 min-w-9 rounded-sf border px-3 py-1.5 text-center text-sm ${n === filters.page ? 'border-sf-primary bg-sf-primary text-sf-on-primary' : 'border-sf-text/15'}`}>{n}</Link>
            ))}
          </nav>
        ) : null}
      </main>
      <Footer {...layout.footer} />
    </Shell>
  );
}
