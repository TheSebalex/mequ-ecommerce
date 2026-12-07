// Las 4 plantillas básicas de la tienda. Cada una es un tema (colores, tipografía, bordes) + el árbol de la
// página de inicio. Al elegirla en el registro la API crea el tema y la página "/" a partir de este archivo;
// después el comerciante la edita con el editor (Craft.js) o la cambia por otra.
import { buildTree, node } from './tree.js';

const nav = (brand, extra = {}) =>
  node('Navbar', {
    brand,
    links: [
      { label: 'Inicio', href: '/' },
      { label: 'Productos', href: '/productos' },
      { label: 'Contacto', href: '/#contacto' },
    ],
    ...extra,
  });

const foot = (brand, extra = {}) =>
  node('Footer', { brand, tagline: 'Hecho en Venezuela con cariño.', links: [{ label: 'Productos', href: '/productos' }], legal: `© ${brand}. Todos los derechos reservados.`, ...extra });

export const TEMPLATES = [
  {
    key: 'vitrina',
    name: 'Vitrina',
    description: 'Tienda de productos con portada, categorías y catálogo en cuadrícula. Ideal para ropa, tecnología, hogar y regalos.',
    mode: 'ecommerce',
    businessTypes: ['retail', 'ropa', 'tecnologia', 'hogar', 'regalos'],
    theme: { primary: '#1ebaa2', accent: '#c51b7e', bg: '#ffffff', surface: '#f2f7f6', text: '#17211f', muted: '#55615e', dark: '#1c2321', radius: 'lg', font: 'Poppins', headingFont: 'Poppins' },
    preview: ['#1ebaa2', '#c51b7e', '#f2f7f6'],
    pages: [
      {
        route: '/',
        type: 'home',
        title: 'Inicio',
        tree: (b) =>
          buildTree([
            nav(b, { showCart: true }),
            node('Hero', { layout: 'image-right', title: `Todo lo que buscas en ${b}`, subtitle: 'Productos seleccionados, precios claros en dólares y bolívares, y entrega rápida.', ctaLabel: 'Comprar ahora', ctaHref: '/productos' }),
            node('Section', { paddingY: 'md' }, [node('CategoryList', { style: 'chips', title: 'Explora por categoría' })]),
            node('Section', { paddingY: 'md' }, [node('ProductGrid', { title: 'Lo más nuevo', columns: 4, limit: 8 })]),
            node('Banner', { text: 'Paga con Pago Móvil, Zelle o divisas', tone: 'accent' }),
            node('Section', { bg: 'soft' }, [node('Features')]),
            foot(b),
          ]),
      },
    ],
  },
  {
    key: 'bodega',
    name: 'Bodega',
    description: 'Abastos, farmacias y mini-mercados: muestra la tasa BCV del día, precios en Bs y productos destacados para comprar rápido.',
    mode: 'ecommerce',
    businessTypes: ['abasto', 'bodega', 'farmacia', 'ferreteria', 'supermercado'],
    theme: { primary: '#15803d', accent: '#f59e0b', bg: '#fffdf7', surface: '#f3f6ec', text: '#1f2a1d', muted: '#5b6757', dark: '#14301c', radius: 'md', font: 'Inter', headingFont: 'Inter' },
    preview: ['#15803d', '#f59e0b', '#f3f6ec'],
    pages: [
      {
        route: '/',
        type: 'home',
        title: 'Inicio',
        tree: (b) =>
          buildTree([
            node('Banner', { text: 'Precios en dólares y bolívares a la tasa BCV del día', tone: 'primary' }),
            nav(b, { showCart: true, showRate: true }),
            node('Hero', { layout: 'centered', height: 'sm', title: 'Tu compra del día, sin filas', subtitle: 'Pide en línea y retira en tienda o recibe en tu casa.', ctaLabel: 'Ver productos', ctaHref: '/productos' }),
            node('Section', { paddingY: 'sm' }, [node('RateBadge', { label: 'Tasa BCV hoy', showEur: true })]),
            node('Section', {}, [node('ProductGrid', { title: 'Destacados de la semana', source: 'featured', columns: 5, limit: 10 })]),
            node('Section', { bg: 'soft' }, [node('CategoryList', { style: 'cards', title: 'Pasillos' })]),
            node('Section', {}, [node('PaymentInfo', { title: 'Formas de pago' })]),
            foot(b),
          ]),
      },
    ],
  },
  {
    key: 'sabor',
    name: 'Sabor',
    description: 'Restaurantes, cafeterías y dulcerías: portada con imagen, menú por categorías, botón de WhatsApp y mapa.',
    mode: 'catalog',
    businessTypes: ['restaurant', 'cafeteria', 'panaderia', 'dulceria', 'comida'],
    theme: { primary: '#c2410c', accent: '#b45309', bg: '#fffaf5', surface: '#fdf0e3', text: '#2b1810', muted: '#6f5648', dark: '#2b1810', radius: 'xl', font: 'DM Sans', headingFont: 'Playfair Display' },
    preview: ['#c2410c', '#b45309', '#fdf0e3'],
    pages: [
      {
        route: '/',
        type: 'home',
        title: 'Inicio',
        tree: (b) =>
          buildTree([
            nav(b, { showCart: false }),
            node('Hero', { layout: 'fullbleed', height: 'lg', eyebrow: 'Hecho al momento', title: b, subtitle: 'Mira el menú y haz tu pedido por WhatsApp o retíralo en el local.', ctaLabel: 'Ver menú', ctaHref: '/productos', secondaryLabel: 'Cómo llegar', secondaryHref: '/#contacto' }),
            node('Section', {}, [node('CategoryList', { style: 'cards', title: 'Nuestro menú' })]),
            node('Section', { bg: 'soft' }, [node('ProductGrid', { title: 'Los favoritos', columns: 3, limit: 6 })]),
            node('Section', { align: 'center' }, [node('WhatsAppCta', { title: '¿Listo para ordenar?', label: 'Pedir por WhatsApp', message: `Hola ${b}, quiero hacer un pedido.` })]),
            node('Section', {}, [node('Map', { title: 'Visítanos', address: 'Agrega la dirección de tu local', query: '' })]),
            foot(b),
          ]),
      },
    ],
  },
  {
    key: 'portafolio',
    name: 'Portafolio',
    description: 'Servicios y profesionales: presentación, ventajas, preguntas frecuentes y contacto directo. Sin carrito de compras.',
    mode: 'portfolio',
    businessTypes: ['servicios', 'salon', 'consultoria', 'taller', 'arte'],
    theme: { primary: '#4338ca', accent: '#0ea5e9', bg: '#ffffff', surface: '#f4f4fb', text: '#16163a', muted: '#5a5a7a', dark: '#16163a', radius: 'md', font: 'Inter', headingFont: 'DM Sans' },
    preview: ['#4338ca', '#0ea5e9', '#f4f4fb'],
    pages: [
      {
        route: '/',
        type: 'home',
        title: 'Inicio',
        tree: (b) =>
          buildTree([
            nav(b, { showCart: false, links: [{ label: 'Inicio', href: '/' }, { label: 'Servicios', href: '/#servicios' }, { label: 'Contacto', href: '/#contacto' }] }),
            node('Hero', { layout: 'centered', title: `${b}: soluciones a tu medida`, subtitle: 'Cuéntanos qué necesitas y te respondemos el mismo día.', ctaLabel: 'Contáctanos', ctaHref: '/#contacto' }),
            node('Section', { bg: 'soft' }, [node('Features', { title: 'Por qué elegirnos' })]),
            node('Section', { maxWidth: 'md' }, [node('RichText', { heading: 'Sobre nosotros', body: 'Somos un equipo con años de experiencia. Aquí puedes contar tu historia, tus valores y los trabajos que te enorgullecen.' })]),
            node('Section', { maxWidth: 'md' }, [node('Faq')]),
            node('Section', { bg: 'primary', align: 'center' }, [node('WhatsAppCta', { title: 'Agenda tu cita', label: 'Escribir por WhatsApp' })]),
            foot(b),
          ]),
      },
    ],
  },
];

export const TEMPLATE_KEYS = TEMPLATES.map((t) => t.key);
export const getTemplate = (key) => TEMPLATES.find((t) => t.key === key) ?? null;

/** Datos públicos de las plantillas para la pantalla de selección (sin los árboles). */
export const templateCatalog = () =>
  TEMPLATES.map(({ key, name, description, mode, businessTypes, theme, preview }) => ({ key, name, description, mode, businessTypes, theme, preview }));

/** Plantilla recomendada para un tipo de negocio (la primera que lo menciona; 'vitrina' si ninguna). */
export const suggestTemplate = (businessType) =>
  TEMPLATES.find((t) => t.businessTypes.includes(String(businessType ?? '').toLowerCase()))?.key ?? 'vitrina';

/** Páginas listas para guardar de una plantilla, con el nombre del negocio ya incrustado. */
export const instantiateTemplate = (key, businessName) => {
  const t = getTemplate(key);
  if (!t) return null;
  const name = String(businessName || 'Mi tienda').slice(0, 80);
  return {
    key: t.key,
    mode: t.mode,
    theme: t.theme,
    pages: t.pages.map((p) => ({ route: p.route, type: p.type, title: p.title, tree: p.tree(name) })),
  };
};
