// Carga de una página del editor (árbol de Craft.js) más los datos que sus bloques piden al servidor.
import { dataNeeds } from '@ecom/storefront-blocks';
import { ApiError, apiGet } from './api.js';

export const loadCraftPage = async (ctx, path) => {
  let page;
  try {
    // La query string de la visita viaja a la API: los bloques propios la usan en filtros {url:'param'}.
    const visit = Object.fromEntries(Object.entries(ctx.query ?? {}).filter(([k, v]) => typeof v === 'string' && /^[A-Za-z_][\w-]{0,31}$/.test(k) && !['path', 'host', 'tenant', 'slug'].includes(k)).slice(0, 10));
    page = await apiGet('/public/page', ctx.req, ctx.query, { ...visit, path });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { notFound: true };
    throw error;
  }
  if (page.redirect) return { redirect: { destination: page.redirect.to, permanent: page.redirect.status === 301 } };

  // Cada ProductGrid trae sus productos según sus propias propiedades (todos, destacados o una categoría).
  const blockData = {};
  await Promise.all(
    dataNeeds(page.tree).filter((n) => n.type === 'ProductGrid').map(async ({ id, props }) => {
      const extra = { limit: props.limit ?? 8 };
      if (props.source === 'featured') extra.featured = 1;
      if (props.source === 'category' && props.categorySlug) extra.category = props.categorySlug;
      const res = await apiGet('/public/products', ctx.req, ctx.query, extra).catch(() => ({ items: [] }));
      blockData[id] = { products: res.items };
    }),
  );
  Object.assign(blockData, page.blockResults ?? {}); // resultados de las consultas de bloques propios (por nodo)
  const urlParams = Object.fromEntries(Object.entries(ctx.query ?? {}).filter(([, v]) => typeof v === 'string').slice(0, 10));
  return { props: { tree: page.tree, blockData, customBlocks: page.customBlocks ?? {}, urlParams, seo: { ...page.seo, title: page.seo?.title || page.title } } };
};
