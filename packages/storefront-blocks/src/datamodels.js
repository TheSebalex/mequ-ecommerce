// Modelos de datos que un bloque personalizado puede consultar. Lista CERRADA y pública: solo datos que ya ve un
// visitante de la tienda (nada de clientes, pedidos ni costos). Cada campo declara su tipo, si se puede filtrar
// y ordenar; el servidor (backend/commerce/services/blockQueries.js) asocia cada campo a una columna fija, así que
// el comerciante nunca escribe SQL ni nombres de columna.
//
// Tipos: string · number · boolean · date.
export const COMPARATORS = {
  string: ['eq', 'ne', 'contains', 'startsWith', 'in', 'isNull', 'notNull'],
  number: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'in', 'isNull', 'notNull'],
  boolean: ['eq'],
  date: ['gt', 'gte', 'lt', 'lte', 'between', 'isNull', 'notNull'],
};

export const COMPARATOR_LABELS = {
  eq: 'es igual a', ne: 'es distinto de', contains: 'contiene', startsWith: 'empieza con', in: 'está en la lista', isNull: 'está vacío', notNull: 'no está vacío',
  gt: 'mayor que', gte: 'mayor o igual', lt: 'menor que', lte: 'menor o igual', between: 'entre',
};

const f = (type, label, extra = {}) => ({ type, label, filter: true, sort: true, ...extra });

export const MODELS = {
  products: {
    label: 'Productos',
    description: 'Productos publicados en la tienda online, con su precio en dólares y bolívares.',
    defaultSort: [{ field: 'createdAt', dir: 'desc' }],
    fields: {
      name: f('string', 'Nombre'), slug: f('string', 'Slug'), sku: f('string', 'SKU'), description: f('string', 'Descripción', { sort: false }),
      shortDescription: f('string', 'Descripción corta', { sort: false }), price: f('number', 'Precio'), priceVes: f('number', 'Precio en Bs'),
      compareAtPrice: f('number', 'Precio anterior'), onSale: f('boolean', 'En oferta (precio anterior mayor)'), available: f('number', 'Disponible'),
      categoryId: f('string', 'Categoría (id)', { sort: false }), categorySlug: f('string', 'Categoría (slug)'), categoryName: f('string', 'Categoría (nombre)'),
      createdAt: f('date', 'Fecha de creación'), imageUrl: { type: 'string', label: 'Imagen', filter: false, sort: false }, url: { type: 'string', label: 'Enlace', filter: false, sort: false },
    },
  },
  categories: {
    label: 'Categorías',
    description: 'Categorías visibles de la tienda.',
    defaultSort: [{ field: 'sortOrder', dir: 'asc' }],
    fields: {
      name: f('string', 'Nombre'), slug: f('string', 'Slug'), icon: f('string', 'Ícono', { sort: false }), featured: f('boolean', 'Destacada'), sortOrder: f('number', 'Orden'),
      parentId: f('string', 'Categoría padre (id)', { sort: false }), id: f('string', 'Id', { sort: false }), productCount: f('number', 'Cantidad de productos'), url: { type: 'string', label: 'Enlace', filter: false, sort: false },
    },
  },
  locations: {
    label: 'Sedes de retiro',
    description: 'Tiendas y puntos donde el cliente puede retirar.',
    defaultSort: [{ field: 'name', dir: 'asc' }],
    fields: { name: f('string', 'Nombre'), address: f('string', 'Dirección', { sort: false }), city: f('string', 'Ciudad'), state: f('string', 'Estado'), phone: f('string', 'Teléfono', { sort: false }), readyMinutes: f('number', 'Minutos para estar listo') },
  },
  paymentMethods: {
    label: 'Métodos de pago',
    description: 'Formas de pago activas en la tienda online.',
    defaultSort: [{ field: 'sortIndex', dir: 'asc' }],
    fields: { name: f('string', 'Nombre'), type: f('string', 'Tipo'), currency: f('string', 'Moneda'), sortIndex: f('number', 'Orden') },
  },
  promotions: {
    label: 'Promociones',
    description: 'Promociones automáticas vigentes (las de cupón no se exponen).',
    defaultSort: [{ field: 'endsAt', dir: 'asc' }],
    fields: { name: f('string', 'Nombre'), discountType: f('string', 'Tipo de descuento'), value: f('number', 'Valor'), startsAt: f('date', 'Desde'), endsAt: f('date', 'Hasta') },
  },
  pages: {
    label: 'Páginas',
    description: 'Páginas publicadas de la tienda (útil para menús y listados).',
    defaultSort: [{ field: 'title', dir: 'asc' }],
    fields: { title: f('string', 'Título'), routePath: f('string', 'Ruta'), pageType: f('string', 'Tipo') },
  },
};

export const MODEL_NAMES = Object.keys(MODELS);
export const fieldType = (model, field) => MODELS[model]?.fields?.[field]?.type ?? null;
export const isFilterable = (model, field) => Boolean(MODELS[model]?.fields?.[field]?.filter);
export const isSortable = (model, field) => Boolean(MODELS[model]?.fields?.[field]?.sort);
