// Encabezado y pie de las páginas internas (productos, carrito…): se toman de la página de inicio publicada para
// que toda la tienda comparta la misma identidad que eligió el comerciante en el editor.
import { ApiError, apiGet } from './api.js';

export const layoutFromTree = (tree, store) => {
  const find = (type) => Object.values(tree ?? {}).find((n) => n?.type?.resolvedName === type)?.props;
  return {
    navbar: find('Navbar') ?? { brand: store.tenant.name, links: [{ label: 'Inicio', href: '/' }, { label: 'Productos', href: '/productos' }], showCart: store.settings.mode === 'ecommerce' },
    footer: find('Footer') ?? { brand: store.tenant.name, tagline: store.settings.slogan ?? '', links: [{ label: 'Productos', href: '/productos' }], showSocial: true, legal: `© ${store.tenant.name}` },
  };
};

export const loadLayout = async (ctx, store) => {
  try {
    const home = await apiGet('/public/page', ctx.req, ctx.query, { path: '/' });
    return layoutFromTree(home.tree, store);
  } catch (error) {
    if (error instanceof ApiError) return layoutFromTree(null, store);
    throw error;
  }
};
