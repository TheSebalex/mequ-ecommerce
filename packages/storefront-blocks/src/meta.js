// Catálogo de bloques de la tienda. Sin React: lo importan la API (para validar lo que guarda el editor),
// el editor (caja de herramientas y panel de propiedades generado desde `fields`) y los bloques (valores
// por defecto). Cada bloque es un componente de Craft.js cuyo `resolvedName` es la clave de este objeto.

const opt = (...pairs) => pairs.map(([value, label]) => ({ value, label }));

/**
 * Tipos de campo: text · textarea · number · select · toggle · image · url · list.
 * `list` lleva `of: [campos]` (cada elemento del arreglo es un objeto con esos campos).
 */
export const BLOCKS = {
  Page: {
    label: 'Página',
    category: 'estructura',
    canvas: true,
    root: true,
    defaults: {},
    fields: [],
  },
  Section: {
    label: 'Sección',
    category: 'estructura',
    canvas: true,
    icon: '▭',
    defaults: { bg: 'default', paddingY: 'md', maxWidth: 'lg', align: 'left' },
    fields: [
      { key: 'bg', label: 'Fondo', type: 'select', options: opt(['default', 'Normal'], ['soft', 'Suave'], ['primary', 'Color principal'], ['dark', 'Oscuro']) },
      { key: 'paddingY', label: 'Espaciado vertical', type: 'select', options: opt(['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande']) },
      { key: 'maxWidth', label: 'Ancho', type: 'select', options: opt(['md', 'Angosto'], ['lg', 'Normal'], ['xl', 'Amplio'], ['full', 'Completo']) },
      { key: 'align', label: 'Alineación', type: 'select', options: opt(['left', 'Izquierda'], ['center', 'Centro']) },
    ],
  },
  Columns: {
    label: 'Columnas',
    category: 'estructura',
    canvas: true,
    icon: '▥',
    defaults: { cols: 2, gap: 'md' },
    fields: [
      { key: 'cols', label: 'Columnas', type: 'number', min: 1, max: 4 },
      { key: 'gap', label: 'Separación', type: 'select', options: opt(['sm', 'Pequeña'], ['md', 'Media'], ['lg', 'Grande']) },
    ],
  },
  Navbar: {
    label: 'Barra superior',
    category: 'encabezado',
    icon: '☰',
    defaults: {
      brand: 'Mi tienda',
      logoUrl: '',
      links: [{ label: 'Inicio', href: '/' }, { label: 'Productos', href: '/productos' }],
      showCart: true,
      showRate: false,
    },
    fields: [
      { key: 'brand', label: 'Nombre', type: 'text' },
      { key: 'logoUrl', label: 'Logo', type: 'image' },
      { key: 'links', label: 'Enlaces', type: 'list', of: [{ key: 'label', label: 'Texto', type: 'text' }, { key: 'href', label: 'Enlace', type: 'url' }] },
      { key: 'showCart', label: 'Mostrar carrito', type: 'toggle' },
      { key: 'showRate', label: 'Mostrar tasa BCV', type: 'toggle' },
    ],
  },
  Hero: {
    label: 'Portada',
    category: 'contenido',
    icon: '🖼',
    defaults: {
      eyebrow: '',
      title: 'Bienvenido a nuestra tienda',
      subtitle: 'Compra en línea y retira en tienda o recibe en tu casa.',
      ctaLabel: 'Ver productos',
      ctaHref: '/productos',
      secondaryLabel: '',
      secondaryHref: '',
      imageUrl: '',
      layout: 'image-right',
      height: 'md',
    },
    fields: [
      { key: 'eyebrow', label: 'Etiqueta superior', type: 'text' },
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'subtitle', label: 'Subtítulo', type: 'textarea' },
      { key: 'ctaLabel', label: 'Botón principal', type: 'text' },
      { key: 'ctaHref', label: 'Enlace del botón', type: 'url' },
      { key: 'secondaryLabel', label: 'Botón secundario', type: 'text' },
      { key: 'secondaryHref', label: 'Enlace secundario', type: 'url' },
      { key: 'imageUrl', label: 'Imagen', type: 'image' },
      { key: 'layout', label: 'Diseño', type: 'select', options: opt(['image-right', 'Imagen a la derecha'], ['image-left', 'Imagen a la izquierda'], ['centered', 'Centrado'], ['fullbleed', 'Imagen de fondo']) },
      { key: 'height', label: 'Altura', type: 'select', options: opt(['sm', 'Baja'], ['md', 'Media'], ['lg', 'Alta']) },
    ],
  },
  Features: {
    label: 'Ventajas',
    category: 'contenido',
    icon: '✦',
    defaults: {
      title: '',
      items: [
        { icon: '🚚', title: 'Envíos a todo el país', text: 'MRW, Zoom y delivery propio.' },
        { icon: '💳', title: 'Paga como quieras', text: 'Pago Móvil, Zelle, divisas y efectivo.' },
        { icon: '🏬', title: 'Retira en tienda', text: 'Listo en pocos minutos.' },
      ],
    },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'items', label: 'Ventajas', type: 'list', of: [{ key: 'icon', label: 'Ícono (emoji)', type: 'text' }, { key: 'title', label: 'Título', type: 'text' }, { key: 'text', label: 'Texto', type: 'textarea' }] },
    ],
  },
  CategoryList: {
    label: 'Categorías',
    category: 'catálogo',
    icon: '▦',
    defaults: { title: 'Categorías', style: 'chips', limit: 8 },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'style', label: 'Estilo', type: 'select', options: opt(['chips', 'Etiquetas'], ['cards', 'Tarjetas']) },
      { key: 'limit', label: 'Máximo', type: 'number', min: 1, max: 24 },
    ],
  },
  ProductGrid: {
    label: 'Productos',
    category: 'catálogo',
    icon: '▤',
    defaults: { title: 'Productos', subtitle: '', source: 'all', categorySlug: '', columns: 4, limit: 8, showVes: true, showAddToCart: true },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'subtitle', label: 'Subtítulo', type: 'text' },
      { key: 'source', label: 'Origen', type: 'select', options: opt(['all', 'Todos'], ['featured', 'Destacados'], ['category', 'De una categoría']) },
      { key: 'categorySlug', label: 'Categoría (slug)', type: 'text' },
      { key: 'columns', label: 'Columnas', type: 'number', min: 1, max: 6 },
      { key: 'limit', label: 'Cantidad', type: 'number', min: 1, max: 48 },
      { key: 'showVes', label: 'Mostrar precio en Bs', type: 'toggle' },
      { key: 'showAddToCart', label: 'Botón agregar', type: 'toggle' },
    ],
  },
  Banner: {
    label: 'Banner',
    category: 'contenido',
    icon: '▬',
    defaults: { text: 'Envío gratis en compras mayores a $50', ctaLabel: '', ctaHref: '', tone: 'primary' },
    fields: [
      { key: 'text', label: 'Texto', type: 'text' },
      { key: 'ctaLabel', label: 'Botón', type: 'text' },
      { key: 'ctaHref', label: 'Enlace', type: 'url' },
      { key: 'tone', label: 'Color', type: 'select', options: opt(['primary', 'Principal'], ['accent', 'Acento'], ['dark', 'Oscuro']) },
    ],
  },
  RateBadge: {
    label: 'Tasa BCV del día',
    category: 'catálogo',
    icon: 'Bs',
    defaults: { label: 'Tasa BCV', showEur: false },
    fields: [
      { key: 'label', label: 'Etiqueta', type: 'text' },
      { key: 'showEur', label: 'Mostrar euro', type: 'toggle' },
    ],
  },
  RichText: {
    label: 'Texto',
    category: 'contenido',
    icon: 'T',
    defaults: { heading: 'Sobre nosotros', body: 'Cuéntale a tus clientes quién eres y qué te hace diferente.', align: 'left' },
    fields: [
      { key: 'heading', label: 'Título', type: 'text' },
      { key: 'body', label: 'Texto', type: 'textarea' },
      { key: 'align', label: 'Alineación', type: 'select', options: opt(['left', 'Izquierda'], ['center', 'Centro']) },
    ],
  },
  Image: {
    label: 'Imagen',
    category: 'contenido',
    icon: '🌄',
    defaults: { src: '', alt: '', rounded: true, caption: '' },
    fields: [
      { key: 'src', label: 'Imagen', type: 'image' },
      { key: 'alt', label: 'Texto alternativo (SEO)', type: 'text' },
      { key: 'rounded', label: 'Bordes redondeados', type: 'toggle' },
      { key: 'caption', label: 'Pie de foto', type: 'text' },
    ],
  },
  Faq: {
    label: 'Preguntas frecuentes',
    category: 'contenido',
    icon: '?',
    defaults: {
      title: 'Preguntas frecuentes',
      items: [
        { q: '¿Cómo puedo pagar?', a: 'Pago Móvil, transferencia, Zelle, efectivo en tienda o divisas.' },
        { q: '¿Hacen envíos?', a: 'Sí, a todo el país por MRW y Zoom, y delivery en la ciudad.' },
      ],
    },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'items', label: 'Preguntas', type: 'list', of: [{ key: 'q', label: 'Pregunta', type: 'text' }, { key: 'a', label: 'Respuesta', type: 'textarea' }] },
    ],
  },
  WhatsAppCta: {
    label: 'Botón de WhatsApp',
    category: 'contacto',
    icon: '💬',
    defaults: { title: '¿Dudas? Escríbenos', label: 'Escribir por WhatsApp', message: 'Hola, quisiera más información.' },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'label', label: 'Texto del botón', type: 'text' },
      { key: 'message', label: 'Mensaje inicial', type: 'textarea' },
    ],
  },
  PaymentInfo: {
    label: 'Métodos de pago',
    category: 'contacto',
    icon: '💳',
    defaults: { title: 'Formas de pago' },
    fields: [{ key: 'title', label: 'Título', type: 'text' }],
  },
  Map: {
    label: 'Mapa',
    category: 'contacto',
    icon: '📍',
    defaults: { title: 'Cómo llegar', address: '', query: '' },
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'address', label: 'Dirección visible', type: 'text' },
      { key: 'query', label: 'Búsqueda del mapa', type: 'text' },
    ],
  },
  Footer: {
    label: 'Pie de página',
    category: 'encabezado',
    icon: '⎯',
    defaults: { brand: 'Mi tienda', tagline: '', links: [], showSocial: true, legal: '' },
    fields: [
      { key: 'brand', label: 'Nombre', type: 'text' },
      { key: 'tagline', label: 'Descripción', type: 'textarea' },
      { key: 'links', label: 'Enlaces', type: 'list', of: [{ key: 'label', label: 'Texto', type: 'text' }, { key: 'href', label: 'Enlace', type: 'url' }] },
      { key: 'showSocial', label: 'Mostrar redes sociales', type: 'toggle' },
      { key: 'legal', label: 'Texto legal', type: 'text' },
    ],
  },
};

BLOCKS.CustomCode = {
  label: 'Código personalizado',
  category: 'avanzado',
  icon: '</>',
  defaults: {
    html: '<section style="padding:3rem 1rem;text-align:center"><h2>Tu título</h2><p>Escribe aquí tu propio HTML.</p></section>',
    css: 'h2 { font-size: 2rem; margin: 0 0 .5rem } p { color: #55615e }',
  },
  fields: [
    { key: 'html', label: 'HTML', type: 'code', lang: 'html' },
    { key: 'css', label: 'CSS (solo afecta a este bloque)', type: 'code', lang: 'css' },
  ],
};

// Bloques creados por el comerciante: un solo tipo de nodo, `block` apunta a su definición y `values` guarda
// sus campos. Los campos se validan con la definición (blockdef.js), no con este esquema.
BLOCKS.Custom = {
  label: 'Bloque personalizado',
  category: 'personalizados',
  icon: '◈',
  defaults: { block: '', values: {} },
  fields: [],
  custom: true,
};

// Todo bloque (menos la raíz y el de código, que ya tiene su CSS) admite CSS propio acotado a ese bloque.
const CSS_FIELD = { key: 'customCss', label: 'CSS personalizado (solo este bloque)', type: 'code', lang: 'css' };
export const fieldsOf = (name) => {
  const meta = BLOCKS[name];
  if (!meta) return [];
  return meta.root || name === 'CustomCode' ? meta.fields : [...meta.fields, CSS_FIELD];
};

export const BLOCK_NAMES = Object.keys(BLOCKS);
export const CATEGORIES = ['estructura', 'encabezado', 'contenido', 'catálogo', 'contacto', 'avanzado', 'personalizados'];
export const isCanvasBlock = (name) => Boolean(BLOCKS[name]?.canvas);

export const defaultPropsOf = (name) => structuredClone(BLOCKS[name]?.defaults ?? {});
