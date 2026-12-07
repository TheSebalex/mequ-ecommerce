// Bloques de la tienda. Son componentes React puros: reciben las propiedades del árbol de Craft.js
// (ver meta.js) y leen los datos de la tienda del contexto. Se renderizan igual en el servidor (SSR) y en el
// editor; el editor los envuelve para hacerlos arrastrables (ver admin-web/src/editor).
//
// Estilo: solo clases de Tailwind ligadas a variables del tema (--sf-*), nunca colores fijos.
import React, { useState } from 'react';
import { useStore } from './context.js';
import { formatMoney, formatRate, paragraphs, whatsappUrl } from './format.js';
import { sanitizeHtml, scopeCss } from './sanitize.js';
import { renderBlockHtml, templateStore, customProps } from './blockdef.js';

const cx = (...c) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------------------------------------
const Link = ({ href, children, className, ...rest }) => {
  const { editor, basePath } = useStore();
  const target = href && href.startsWith('/') ? `${basePath}${href}` : href;
  return (
    <a href={target || '#'} className={className} onClick={editor ? (e) => e.preventDefault() : undefined} {...rest}>
      {children}
    </a>
  );
};

const Btn = ({ href, children, variant = 'primary', className }) => {
  const styles = {
    primary: 'bg-sf-primary text-sf-on-primary hover:opacity-90',
    accent: 'bg-sf-accent text-sf-on-accent hover:opacity-90',
    ghost: 'border border-sf-text/20 text-sf-text hover:bg-sf-text/5',
    light: 'bg-[#ffffff] text-sf-dark hover:bg-[#ffffff]/90',
  }[variant];
  return (
    <Link href={href} className={cx('inline-flex items-center justify-center rounded-sf px-5 py-2.5 text-sm font-semibold transition', styles, className)}>
      {children}
    </Link>
  );
};

const Heading = ({ title, subtitle, align = 'left' }) =>
  title || subtitle ? (
    <div className={cx('mb-6', align === 'center' && 'text-center')}>
      {title ? <h2 className="font-sf-heading text-2xl font-bold tracking-tight text-sf-text sm:text-3xl">{title}</h2> : null}
      {subtitle ? <p className="mt-1 text-sm text-sf-muted">{subtitle}</p> : null}
    </div>
  ) : null;

const WIDTH = { md: 'max-w-3xl', lg: 'max-w-6xl', xl: 'max-w-7xl', full: 'max-w-none' };
const PAD = { sm: 'py-6', md: 'py-12', lg: 'py-20' };
const BG = {
  default: '',
  soft: 'bg-sf-surface',
  primary: 'bg-sf-primary text-sf-on-primary [&_h2]:text-sf-on-primary [&_p]:text-sf-on-primary/90',
  dark: 'bg-sf-dark text-sf-on-dark [&_h2]:text-sf-on-dark [&_p]:text-sf-on-dark/80',
};

// ---------------------------------------------------------------------------------------------------------
// Código del comerciante (siempre saneado: ver sanitize.js)
// ---------------------------------------------------------------------------------------------------------
/** Envuelve un bloque con su CSS propio acotado (`.sfc-<id> …`). Sin CSS no agrega nada al DOM. */
export const CssScope = ({ nodeId, css, children }) => {
  const scoped = css ? scopeCss(css, `sfc-${nodeId}`) : '';
  if (!scoped) return children;
  return (
    <div className={`sfc-${nodeId}`}>
      <style dangerouslySetInnerHTML={{ __html: scoped }} />
      {children}
    </div>
  );
};

/**
 * Bloque de HTML + CSS libres. Defensa en capas: el servidor ya lo sanó al guardar y al servir; aquí se vuelve a sanear
 * al renderizar (nunca se confía en lo almacenado) y el contenedor usa `contain: layout paint` para que nada pueda
 * salirse de su caja, cubrir el resto de la página ni posicionarse respecto a la ventana.
 */
export const CustomCode = ({ nodeId, html, css }) => {
  const { editor } = useStore();
  const clean = sanitizeHtml(html).html;
  const scoped = css ? scopeCss(css, `sfc-${nodeId}`) : '';
  return (
    <div className={`sfc-${nodeId}`} style={{ contain: 'layout paint', overflow: 'hidden', position: 'relative', isolation: 'isolate' }}>
      {scoped ? <style dangerouslySetInnerHTML={{ __html: scoped }} /> : null}
      {clean ? <div dangerouslySetInnerHTML={{ __html: clean }} /> : editor ? <p style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Bloque de código vacío</p> : null}
    </div>
  );
};

/**
 * Presentación basada en una definición del comerciante (bloque propio o personalización de uno predeterminado).
 * La plantilla se evalúa con datos de solo lectura y el HTML resultante se sanea; el CSS se acota al bloque.
 */
export const TemplateBlock = ({ nodeId, def, props }) => {
  const { editor, store, blockData, urlParams } = useStore();
  const { html, error } = renderBlockHtml(def, { props, results: blockData?.[nodeId] ?? {}, store: templateStore(store), url: urlParams });
  const scoped = def.css ? scopeCss(def.css, `sfb-${nodeId}`) : '';
  if (!html) {
    return editor ? <p style={{ padding: '2rem', textAlign: 'center', opacity: 0.6 }}>{error ? `Plantilla con error: ${error}` : 'Bloque sin contenido'}</p> : null;
  }
  return (
    <div className={`sfb-${nodeId}`} style={{ contain: 'layout paint', overflow: 'hidden', position: 'relative', isolation: 'isolate' }}>
      {scoped ? <style dangerouslySetInnerHTML={{ __html: scoped }} /> : null}
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
};

/** Bloque creado por el comerciante: `block` apunta a su definición, `values` guarda los campos. */
export const Custom = ({ nodeId, block, values }) => {
  const { customBlocks, editor } = useStore();
  const entry = Object.prototype.hasOwnProperty.call(customBlocks ?? {}, block) ? customBlocks[block] : null;
  if (!entry) return editor ? <p style={{ padding: '2rem', textAlign: 'center', opacity: 0.6 }}>Bloque «{block}» no encontrado</p> : null;
  return <TemplateBlock nodeId={nodeId} def={entry.def} props={customProps({ values }, entry.def)} />;
};

// ---------------------------------------------------------------------------------------------------------
// Estructura
// ---------------------------------------------------------------------------------------------------------
export const Page = ({ children }) => <main className="min-h-screen bg-sf-bg text-sf-text">{children}</main>;

export const Section = ({ bg = 'default', paddingY = 'md', maxWidth = 'lg', align = 'left', children }) => (
  <section className={cx(BG[bg], PAD[paddingY])}>
    <div className={cx('mx-auto px-4 sm:px-6', WIDTH[maxWidth], align === 'center' && 'text-center')}>{children}</div>
  </section>
);

export const Columns = ({ cols = 2, gap = 'md', children }) => (
  <div className={cx('grid', { 1: 'grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-2 lg:grid-cols-4' }[cols] ?? 'md:grid-cols-2', { sm: 'gap-3', md: 'gap-6', lg: 'gap-10' }[gap])}>
    {children}
  </div>
);

// ---------------------------------------------------------------------------------------------------------
// Encabezado y pie
// ---------------------------------------------------------------------------------------------------------
export const Navbar = ({ brand, logoUrl, links = [], showCart = true, showRate = false }) => {
  const { store, cart, editor } = useStore();
  const [open, setOpen] = useState(false);
  const usd = store?.rates?.USD;
  return (
    <header className="sticky top-0 z-30 border-b border-sf-text/10 bg-sf-bg/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-sf-heading text-lg font-bold text-sf-text">
          {logoUrl ? <img src={logoUrl} alt={brand} className="h-9 w-9 rounded-sf object-cover" /> : null}
          <span>{brand}</span>
        </Link>
        <nav className="hidden items-center gap-6 text-sm font-medium text-sf-muted md:flex">
          {links.map((l, i) => (
            <Link key={i} href={l.href} className="transition hover:text-sf-primary">{l.label}</Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          {showRate && usd ? <span className="hidden rounded-full bg-sf-primary-soft px-3 py-1 text-xs font-semibold text-sf-primary sm:inline">BCV {formatRate(usd)}</span> : null}
          {showCart ? (
            <Link href="/carrito" className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-sf-text/15 text-sf-text transition hover:bg-sf-text/5" aria-label="Carrito">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6" /></svg>
              {cart.count > 0 ? <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-sf-accent px-1 text-[11px] font-bold text-sf-on-accent">{cart.count}</span> : null}
            </Link>
          ) : null}
          <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-sf-text/15 md:hidden" aria-label="Menú" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
          </button>
        </div>
      </div>
      {open && !editor ? (
        <nav className="border-t border-sf-text/10 bg-sf-bg px-4 py-3 md:hidden">
          {links.map((l, i) => (
            <Link key={i} href={l.href} className="block rounded-sf px-3 py-2 text-sm font-medium text-sf-text hover:bg-sf-text/5">{l.label}</Link>
          ))}
        </nav>
      ) : null}
    </header>
  );
};

export const Footer = ({ brand, tagline, links = [], showSocial = true, legal }) => {
  const { store } = useStore();
  const social = store?.settings?.socialLinks ?? {};
  const wa = store?.settings?.whatsappNumber;
  return (
    <footer id="contacto" className="bg-sf-dark text-sf-on-dark">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
        <div>
          <p className="font-sf-heading text-xl font-bold">{brand}</p>
          {tagline ? <p className="mt-2 max-w-sm text-sm opacity-80">{tagline}</p> : null}
        </div>
        <ul className="space-y-2 text-sm">
          {links.map((l, i) => (
            <li key={i}><Link href={l.href} className="opacity-80 transition hover:opacity-100">{l.label}</Link></li>
          ))}
        </ul>
        <div className="space-y-2 text-sm">
          {wa ? <a className="block opacity-80 hover:opacity-100" href={whatsappUrl(wa)}>WhatsApp: +{String(wa).replace(/\D/g, '')}</a> : null}
          {store?.tenant?.phone ? <p className="opacity-80">Tel: {store.tenant.phone}</p> : null}
          {showSocial ? Object.entries(social).map(([k, url]) => (
            <a key={k} href={url} target="_blank" rel="noopener noreferrer" className="block capitalize opacity-80 hover:opacity-100">{k}</a>
          )) : null}
        </div>
      </div>
      {legal ? <p className="border-t border-white/10 px-4 py-4 text-center text-xs opacity-60">{legal}</p> : null}
    </footer>
  );
};

// ---------------------------------------------------------------------------------------------------------
// Contenido
// ---------------------------------------------------------------------------------------------------------
const HERO_H = { sm: 'min-h-[320px]', md: 'min-h-[460px]', lg: 'min-h-[620px]' };

export const Hero = ({ eyebrow, title, subtitle, ctaLabel, ctaHref, secondaryLabel, secondaryHref, imageUrl, layout = 'image-right', height = 'md' }) => {
  const buttons = (light) => (
    <div className={cx('mt-7 flex flex-wrap gap-3', layout === 'centered' && 'justify-center')}>
      {ctaLabel ? <Btn href={ctaHref} variant={light ? 'light' : 'primary'}>{ctaLabel}</Btn> : null}
      {secondaryLabel ? <Btn href={secondaryHref} variant={light ? 'ghost' : 'ghost'} className={light ? 'border-white/40 text-[#ffffff] hover:bg-white/10' : ''}>{secondaryLabel}</Btn> : null}
    </div>
  );
  const copy = (light) => (
    <>
      {eyebrow ? <p className={cx('mb-3 text-xs font-semibold uppercase tracking-widest', light ? 'text-[#ffffff]/80' : 'text-sf-primary')}>{eyebrow}</p> : null}
      <h1 className={cx('font-sf-heading text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl', light ? 'text-[#ffffff]' : 'text-sf-text')}>{title}</h1>
      {subtitle ? <p className={cx('mt-4 max-w-xl text-base leading-relaxed sm:text-lg', light ? 'text-[#ffffff]/85' : 'text-sf-muted', layout === 'centered' && 'mx-auto')}>{subtitle}</p> : null}
      {buttons(light)}
    </>
  );

  if (layout === 'fullbleed') {
    return (
      <section className={cx('relative flex items-center overflow-hidden bg-sf-dark', HERO_H[height])}>
        {imageUrl ? <img src={imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60" /> : <div className="absolute inset-0 bg-gradient-to-br from-sf-primary to-sf-dark" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-black/10" />
        <div className="relative mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">{copy(true)}</div>
      </section>
    );
  }
  if (layout === 'centered') {
    return (
      <section className={cx('flex items-center bg-gradient-to-b from-sf-primary-soft/60 to-sf-bg', HERO_H[height])}>
        <div className="mx-auto w-full max-w-3xl px-4 py-14 text-center sm:px-6">{copy(false)}</div>
      </section>
    );
  }
  return (
    <section className={cx('flex items-center', HERO_H[height])}>
      <div className={cx('mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 md:grid-cols-2', layout === 'image-left' && 'md:[&>*:first-child]:order-2')}>
        <div>{copy(false)}</div>
        <div className="aspect-[4/3] overflow-hidden rounded-sf bg-sf-primary-soft">
          {imageUrl ? <img src={imageUrl} alt={title} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-5xl opacity-40">🛍️</div>}
        </div>
      </div>
    </section>
  );
};

export const Features = ({ title, items = [] }) => (
  <div>
    <Heading title={title} align="center" />
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((it, i) => (
        <div key={i} className="rounded-sf border border-sf-text/10 bg-sf-bg p-6 shadow-sm">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-sf-primary-soft text-xl">{it.icon || '✦'}</div>
          <h3 className="font-sf-heading text-base font-bold text-sf-text">{it.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-sf-muted">{it.text}</p>
        </div>
      ))}
    </div>
  </div>
);

export const Banner = ({ text, ctaLabel, ctaHref, tone = 'primary' }) => (
  <div className={cx('px-4 py-3 text-center text-sm font-semibold', { primary: 'bg-sf-primary text-sf-on-primary', accent: 'bg-sf-accent text-sf-on-accent', dark: 'bg-sf-dark text-sf-on-dark' }[tone])}>
    <span>{text}</span>
    {ctaLabel ? <Link href={ctaHref} className="ml-3 underline underline-offset-2">{ctaLabel}</Link> : null}
  </div>
);

export const RichText = ({ heading, body, align = 'left' }) => (
  <div className={cx(align === 'center' && 'text-center')}>
    <Heading title={heading} align={align} />
    <div className="space-y-3 text-base leading-relaxed text-sf-muted">{paragraphs(body).map((p, i) => <p key={i}>{p}</p>)}</div>
  </div>
);

export const Image = ({ src, alt, rounded = true, caption }) =>
  src ? (
    <figure>
      <img src={src} alt={alt || ''} className={cx('w-full object-cover', rounded && 'rounded-sf')} />
      {caption ? <figcaption className="mt-2 text-center text-xs text-sf-muted">{caption}</figcaption> : null}
    </figure>
  ) : (
    <div className="flex aspect-video w-full items-center justify-center rounded-sf bg-sf-surface text-sf-muted">Imagen</div>
  );

export const Faq = ({ title, items = [] }) => (
  <div>
    <Heading title={title} align="center" />
    <div className="divide-y divide-sf-text/10 rounded-sf border border-sf-text/10 bg-sf-bg">
      {items.map((it, i) => (
        <details key={i} className="group p-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-sf-text">
            {it.q}
            <span className="text-sf-primary transition group-open:rotate-45">＋</span>
          </summary>
          <p className="mt-2 text-sm leading-relaxed text-sf-muted">{it.a}</p>
        </details>
      ))}
    </div>
  </div>
);

// ---------------------------------------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------------------------------------
const COLS = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-2 md:grid-cols-3', 4: 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4', 5: 'grid-cols-2 md:grid-cols-3 lg:grid-cols-5', 6: 'grid-cols-2 md:grid-cols-4 lg:grid-cols-6' };

export const ProductCard = ({ product, showVes, showAddToCart, currency }) => {
  const { cart, store, editor } = useStore();
  const out = product.available !== null && product.available !== undefined && product.available <= 0;
  const canBuy = store?.settings?.mode === 'ecommerce' && showAddToCart && !out;
  return (
    <article className="group flex flex-col overflow-hidden rounded-sf border border-sf-text/10 bg-sf-bg transition hover:shadow-lg">
      <Link href={`/producto/${product.slug}`} className="block aspect-square overflow-hidden bg-sf-surface">
        {product.imageUrl ? <img src={product.imageUrl} alt={product.name} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" /> : <div className="flex h-full w-full items-center justify-center text-4xl opacity-30">📦</div>}
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <Link href={`/producto/${product.slug}`} className="line-clamp-2 text-sm font-semibold text-sf-text hover:text-sf-primary">{product.name}</Link>
        <div className="mt-auto pt-2">
          <p className="text-base font-bold text-sf-text">
            {formatMoney(product.price, currency)}
            {product.compareAtPrice && product.compareAtPrice > product.price ? <span className="ml-2 text-xs font-normal text-sf-muted line-through">{formatMoney(product.compareAtPrice, currency)}</span> : null}
          </p>
          {showVes && product.priceVes ? <p className="text-xs text-sf-muted">{formatMoney(product.priceVes, 'VES')}</p> : null}
        </div>
        {out ? <p className="text-xs font-semibold text-sf-accent">Agotado</p> : null}
        {canBuy ? (
          <button type="button" onClick={editor ? undefined : () => cart.add(product, 1)} className="mt-2 rounded-sf bg-sf-primary px-3 py-2 text-xs font-semibold text-sf-on-primary transition hover:opacity-90">
            Agregar
          </button>
        ) : null}
      </div>
    </article>
  );
};

export const ProductGrid = ({ nodeId, title, subtitle, columns = 4, limit = 8, showVes = true, showAddToCart = true }) => {
  const { store, blockData } = useStore();
  const products = (blockData?.[nodeId]?.products ?? blockData?.__default?.products ?? []).slice(0, limit);
  const currency = store?.currency ?? 'USD';
  return (
    <div>
      <Heading title={title} subtitle={subtitle} />
      {products.length ? (
        <div className={cx('grid gap-4', COLS[columns] ?? COLS[4])}>
          {products.map((p) => <ProductCard key={p.variantId ?? p.id} product={p} showVes={showVes && store?.showVes !== false} showAddToCart={showAddToCart} currency={currency} />)}
        </div>
      ) : (
        <p className="rounded-sf border border-dashed border-sf-text/20 p-8 text-center text-sm text-sf-muted">Aún no hay productos para mostrar.</p>
      )}
    </div>
  );
};

export const CategoryList = ({ nodeId, title, style = 'chips', limit = 8 }) => {
  const { store, blockData } = useStore();
  const cats = (blockData?.[nodeId]?.categories ?? store?.categories ?? []).slice(0, limit);
  if (!cats.length) return <Heading title={title} subtitle="Crea categorías en el panel para que aparezcan aquí." />;
  return (
    <div>
      <Heading title={title} />
      {style === 'cards' ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {cats.map((c) => (
            <Link key={c.id} href={`/productos?categoria=${c.slug}`} className="flex aspect-[4/3] items-end rounded-sf bg-gradient-to-br from-sf-primary-soft to-sf-surface p-4 font-sf-heading text-lg font-bold text-sf-text transition hover:shadow-lg">
              {c.name}
            </Link>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => (
            <Link key={c.id} href={`/productos?categoria=${c.slug}`} className="rounded-full border border-sf-text/15 px-4 py-2 text-sm font-medium text-sf-text transition hover:border-sf-primary hover:bg-sf-primary-soft">
              {c.name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};

export const RateBadge = ({ label = 'Tasa BCV', showEur = false }) => {
  const { store } = useStore();
  const r = store?.rates ?? {};
  if (!r.USD) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 rounded-sf border border-sf-primary/30 bg-sf-primary-soft px-4 py-3 text-sm">
      <span className="font-semibold text-sf-text">{label}</span>
      <span className="rounded-full bg-sf-bg px-3 py-1 font-bold text-sf-primary">$ 1 = Bs. {formatRate(r.USD)}</span>
      {showEur && r.EUR ? <span className="rounded-full bg-sf-bg px-3 py-1 font-bold text-sf-primary">€ 1 = Bs. {formatRate(r.EUR)}</span> : null}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------
// Contacto
// ---------------------------------------------------------------------------------------------------------
export const WhatsAppCta = ({ title, label, message }) => {
  const { store } = useStore();
  const url = whatsappUrl(store?.settings?.whatsappNumber, message);
  return (
    <div className="text-center">
      {title ? <h2 className="font-sf-heading text-2xl font-bold sm:text-3xl">{title}</h2> : null}
      {url || !store ? (
        <a href={url || '#'} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-6 py-3 text-sm font-bold text-[#ffffff] shadow-lg transition hover:brightness-95">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5A11 11 0 0 0 3.2 17.3L2 22l4.8-1.2A11 11 0 1 0 20.5 3.5zM12 20a8.9 8.9 0 0 1-4.5-1.2l-.3-.2-2.8.7.8-2.7-.2-.3A8.9 8.9 0 1 1 12 20zm4.9-6.6c-.3-.1-1.6-.8-1.8-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.6 0a7.3 7.3 0 0 1-3.6-3.1c-.3-.5.3-.5.8-1.5.1-.2 0-.3 0-.5l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.6-.3z" /></svg>
          {label}
        </a>
      ) : (
        <p className="mt-3 text-sm text-sf-muted">Configura el número de WhatsApp en Tienda → Ajustes.</p>
      )}
    </div>
  );
};

export const PaymentInfo = ({ title }) => {
  const { store } = useStore();
  const methods = store?.paymentMethods ?? [];
  const label = { pago_movil: 'Pago Móvil', bank_transfer: 'Transferencia', zelle: 'Zelle', cash: 'Efectivo', debit_card: 'Tarjeta', credit_card: 'Tarjeta', crypto: 'Cripto' };
  return (
    <div>
      <Heading title={title} align="center" />
      <div className="flex flex-wrap justify-center gap-3">
        {methods.map((m) => (
          <div key={m.id} className="min-w-44 rounded-sf border border-sf-text/10 bg-sf-bg px-4 py-3 text-center">
            <p className="text-sm font-bold text-sf-text">{m.name}</p>
            <p className="text-xs text-sf-muted">{label[m.type] ?? m.type} · {m.currency}</p>
          </div>
        ))}
        {!methods.length ? <p className="text-sm text-sf-muted">Activa tus métodos de pago en el panel.</p> : null}
      </div>
    </div>
  );
};

export const Map = ({ title, address, query }) => {
  const q = query || address;
  return (
    <div>
      <Heading title={title} subtitle={address} />
      {q ? (
        <iframe title="Mapa" className="h-80 w-full rounded-sf border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps?q=${encodeURIComponent(q)}&output=embed`} />
      ) : (
        <div className="flex h-60 items-center justify-center rounded-sf bg-sf-surface text-sm text-sf-muted">Escribe la dirección del local para mostrar el mapa.</div>
      )}
    </div>
  );
};
