// Estructura común de toda página de la tienda: <head> (SEO + fuentes + analítica), variables del tema,
// proveedor de contexto para los bloques y botón flotante de WhatsApp.
import Head from 'next/head';
import { StoreProvider } from '@ecom/storefront-blocks';
import { googleFontsHref, themeVars, whatsappUrl } from '@ecom/storefront-blocks';
import { CartProvider, useCart } from '../lib/cart.js';

// Solo IDs con el formato esperado llegan al <script>: lo que guarda el comerciante nunca se inyecta tal cual.
const GA4 = /^G-[A-Z0-9]{4,14}$/;
const META_PIXEL = /^\d{8,20}$/;

const Analytics = ({ analytics }) => {
  const ga = GA4.test(analytics?.ga4 ?? '') ? analytics.ga4 : null;
  const px = META_PIXEL.test(analytics?.meta_pixel ?? '') ? analytics.meta_pixel : null;
  return (
    <>
      {ga ? (
        <>
          <script async src={`https://www.googletagmanager.com/gtag/js?id=${ga}`} />
          <script dangerouslySetInnerHTML={{ __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${ga}');` }} />
        </>
      ) : null}
      {px ? (
        <script dangerouslySetInnerHTML={{ __html: `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${px}');fbq('track','PageView');` }} />
      ) : null}
    </>
  );
};

const Inner = ({ store, blockData, customBlocks, urlParams, seo, children }) => {
  const cart = useCart();
  const title = seo?.title || store.settings.seoTitle || store.tenant.name;
  const description = seo?.description || store.settings.seoDescription || store.settings.slogan || '';
  const wa = store.settings.whatsappButton ? whatsappUrl(store.settings.whatsappNumber, `Hola ${store.tenant.name}`) : '';
  return (
    <StoreProvider value={{ store, blockData, customBlocks: customBlocks ?? {}, urlParams: urlParams ?? {}, cart }}>
      <Head>
        <title>{title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {description ? <meta name="description" content={description} /> : null}
        <meta property="og:title" content={title} />
        {description ? <meta property="og:description" content={description} /> : null}
        <meta property="og:type" content="website" />
        {seo?.canonical ? <link rel="canonical" href={seo.canonical} /> : null}
        {seo?.noindex ? <meta name="robots" content="noindex" /> : null}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={googleFontsHref(store.theme)} />
        <Analytics analytics={store.settings.analytics} />
      </Head>
      <div className="sf-root min-h-screen" style={themeVars(store.theme)}>
        {children}
        {wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-xl transition hover:scale-105">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5A11 11 0 0 0 3.2 17.3L2 22l4.8-1.2A11 11 0 1 0 20.5 3.5zM12 20a8.9 8.9 0 0 1-4.5-1.2l-.3-.2-2.8.7.8-2.7-.2-.3A8.9 8.9 0 1 1 12 20z" /></svg>
          </a>
        ) : null}
      </div>
    </StoreProvider>
  );
};

export const Shell = ({ store, blockData = {}, customBlocks, urlParams, seo, children }) => (
  <CartProvider slug={store.tenant.slug}>
    <Inner store={store} blockData={blockData} customBlocks={customBlocks} urlParams={urlParams} seo={seo}>{children}</Inner>
  </CartProvider>
);

export const Offline = () => (
  <main style={{ fontFamily: 'system-ui, sans-serif' }} className="flex min-h-screen items-center justify-center bg-neutral-50 p-6 text-center">
    <div>
      <p className="text-5xl">🏪</p>
      <h1 className="mt-4 text-2xl font-bold text-neutral-900">Esta tienda no está disponible</h1>
      <p className="mt-2 text-neutral-600">Puede que el enlace esté mal escrito o que la tienda esté en mantenimiento.</p>
    </div>
  </main>
);
