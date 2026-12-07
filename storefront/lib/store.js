// Carga común de las páginas de la tienda: datos del comercio + manejo de errores (404 / tienda apagada).
import { ApiError, apiGet } from './api.js';

/**
 * Envuelve un getServerSideProps: trae el bundle de la tienda (tema, ajustes, tasas, categorías…) y llama a
 * `load({ store, ctx })` para los datos de la página. Si la tienda no existe o está apagada responde 404.
 */
export const withStore = (load, { cache = 'public, s-maxage=20, stale-while-revalidate=120' } = {}) => async (ctx) => {
  try {
    const store = await apiGet('/public/store', ctx.req, ctx.query);
    const page = (await load({ store, ctx })) ?? {};
    if (page.notFound) return { notFound: true };
    if (page.redirect) return { redirect: page.redirect };
    if (cache && ctx.req.method === 'GET') ctx.res.setHeader('Cache-Control', cache);
    return { props: { store, ...page.props } };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.code === 'STORE_OFFLINE')) {
      ctx.res.statusCode = 404;
      return { props: { store: null, offline: true } };
    }
    throw error;
  }
};

export { ApiError, apiGet };
