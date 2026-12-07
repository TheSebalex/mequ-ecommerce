// Diseñador visual de bloques. El comerciante arma el bloque arrastrando elementos (sección, columnas, título, texto,
// botón, imagen, «repetir por cada…», «mostrar si…») y aquí se define ese árbol como DATOS, se sanea y se COMPILA a la
// misma plantilla HTML (ver templating.js) que antes había que escribir a mano. Nada se ejecuta: el resultado pasa por
// el mismo motor declarativo y el mismo saneador que cualquier bloque propio.
//
// Sin React: lo importan la API (sanitizeBlockDef recompila SIEMPRE desde el árbol, nunca confía en el HTML que llegue),
// el diseñador de admin-web (caja de elementos, panel de propiedades y clases del lienzo) y los tests.
//
// Las clases de Tailwind están escritas completas en este archivo (el preset lo incluye en `content`), así que el
// diseño visual nunca depende de clases que el CSS de la tienda no haya generado.
import { BLOCKS } from './meta.js';
import { MODELS } from './datamodels.js';

const opt = (...pairs) => pairs.map(([value, label]) => ({ value, label }));
const cx = (...c) => c.filter(Boolean).join(' ');
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

export const MAX_VISUAL_NODES = 80;
export const MAX_VISUAL_DEPTH = 6;

// ---------------------------------------------------------------------------------------------------------
// Clases (vocabulario cerrado)
// ---------------------------------------------------------------------------------------------------------
const BG = { default: '', soft: 'bg-sf-surface', primary: 'bg-sf-primary text-sf-on-primary', dark: 'bg-sf-dark text-sf-on-dark' };
const PAD = { sm: 'py-6', md: 'py-12', lg: 'py-20' };
const WIDTH = { md: 'max-w-3xl', lg: 'max-w-6xl', xl: 'max-w-7xl', full: 'max-w-none' };
const ALIGN = { inherit: '', left: 'text-left', center: 'text-center', right: 'text-right' };
const COLOR = { inherit: '', text: 'text-sf-text', muted: 'text-sf-muted', primary: 'text-sf-primary', accent: 'text-sf-accent', light: 'text-[#ffffff]', soft: 'opacity-75' };
const H_SIZE = { sm: 'text-lg', md: 'text-xl', lg: 'text-2xl sm:text-3xl', xl: 'text-4xl sm:text-5xl' };
const T_SIZE = { xs: 'text-xs', sm: 'text-sm', md: 'text-base', lg: 'text-lg sm:text-xl', xl: 'text-3xl' };
const WEIGHT = { normal: '', semibold: 'font-semibold', bold: 'font-bold' };
const GAP = { sm: 'gap-3', md: 'gap-6', lg: 'gap-10' };
const COLS = { 1: 'grid-cols-1', 2: 'grid-cols-1 md:grid-cols-2', 3: 'grid-cols-1 md:grid-cols-3', 4: 'grid-cols-2 md:grid-cols-4' };
const RCOLS = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-2 md:grid-cols-3', 4: 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4', 5: 'grid-cols-2 md:grid-cols-3 lg:grid-cols-5', 6: 'grid-cols-2 md:grid-cols-4 lg:grid-cols-6' };
const CARD = { plain: '', bordered: 'overflow-hidden rounded-sf border border-sf-text/10 bg-sf-bg shadow-sm', soft: 'overflow-hidden rounded-sf bg-sf-surface', tinted: 'overflow-hidden rounded-sf bg-sf-primary-soft' };
const CARD_PAD = { none: '', sm: 'p-3', md: 'p-6', lg: 'p-10' };
const BTN = {
  primary: 'bg-sf-primary text-sf-on-primary hover:opacity-90',
  accent: 'bg-sf-accent text-sf-on-accent hover:opacity-90',
  ghost: 'border border-sf-text/20 text-sf-text hover:bg-sf-text/5',
  light: 'bg-[#ffffff] text-sf-dark hover:opacity-90',
};
const JUSTIFY = { left: 'justify-start', center: 'justify-center', right: 'justify-end' };
const RATIO = { auto: '', video: 'aspect-video', square: 'aspect-square', photo: 'aspect-[4/3]', wide: 'aspect-[21/9]' };
const SPACE = { sm: 'h-4', md: 'h-8', lg: 'h-16' };

/** Clases de cada pieza; las usa el compilador y también el lienzo del diseñador, así lo que se ve es lo que se publica. */
export const visualClass = {
  section: (p) => cx(BG[p.bg], PAD[p.paddingY]),
  sectionInner: (p) => cx('mx-auto px-4 sm:px-6', WIDTH[p.maxWidth], p.align === 'center' && 'text-center'),
  columns: (p) => cx('grid', COLS[p.cols], GAP[p.gap]),
  card: (p) => cx(p.href && 'block transition hover:shadow-md', CARD[p.tone], CARD_PAD[p.padding]),
  heading: (p) => cx('font-sf-heading font-bold tracking-tight', H_SIZE[p.size], COLOR[p.color], ALIGN[p.align]),
  text: (p) => cx('leading-relaxed whitespace-pre-line', T_SIZE[p.size], COLOR[p.color], ALIGN[p.align], WEIGHT[p.weight], p.caps && 'uppercase tracking-widest'),
  buttonRow: (p) => cx('flex', JUSTIFY[p.align]),
  button: (p) => cx('inline-flex items-center justify-center rounded-sf px-5 py-2.5 text-sm font-semibold transition', BTN[p.variant]),
  image: (p) => cx('w-full object-cover', RATIO[p.ratio], p.rounded && 'rounded-sf'),
  imageEmpty: (p) => cx('flex w-full items-center justify-center bg-sf-surface text-sm text-sf-muted', RATIO[p.ratio] || 'aspect-video', p.rounded && 'rounded-sf'),
  link: (p) => cx('block transition', T_SIZE[p.size], COLOR[p.color], p.dim && 'opacity-80 hover:opacity-100'),
  details: () => 'group overflow-hidden rounded-sf border border-sf-text/10 bg-sf-bg p-4',
  detailsSummary: () => 'cursor-pointer font-semibold text-sf-text',
  detailsBody: () => 'mt-2 text-sm leading-relaxed text-sf-muted whitespace-pre-line',
  spacer: (p) => SPACE[p.size],
  repeat: (p) => cx('grid', RCOLS[p.columns] ?? RCOLS[3], GAP[p.gap]),
  repeatItem: () => 'flex min-w-0 flex-col gap-2',
  repeatEmpty: () => 'col-span-full text-sm text-sf-muted',
};

// ---------------------------------------------------------------------------------------------------------
// Catálogo de elementos
// ---------------------------------------------------------------------------------------------------------
// Tipos de campo: text · textarea · number · select · toggle · image · url (como meta.js) y además
//   path  nombre de una lista (campo o consulta) · cond  condición simple («campo», «gt price 10»).
const SIZE_OPTS = opt(['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande']);
const COLOR_OPTS = opt(['inherit', 'Heredado'], ['soft', 'Heredado, atenuado'], ['text', 'Texto'], ['muted', 'Gris'], ['primary', 'Color principal'], ['accent', 'Acento'], ['light', 'Blanco']);
const ALIGN_OPTS = opt(['inherit', 'Heredada'], ['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']);

export const VISUAL = {
  section: {
    label: 'Sección', icon: '▭', group: 'estructura', canvas: true,
    defaults: { bg: 'default', paddingY: 'md', maxWidth: 'lg', align: 'left' },
    fields: [
      { key: 'bg', label: 'Fondo', type: 'select', options: opt(['default', 'Normal'], ['soft', 'Suave'], ['primary', 'Color principal'], ['dark', 'Oscuro']) },
      { key: 'paddingY', label: 'Espaciado vertical', type: 'select', options: SIZE_OPTS },
      { key: 'maxWidth', label: 'Ancho', type: 'select', options: opt(['md', 'Angosto'], ['lg', 'Normal'], ['xl', 'Amplio'], ['full', 'Completo']) },
      { key: 'align', label: 'Alineación del texto', type: 'select', options: opt(['left', 'Izquierda'], ['center', 'Centro']) },
    ],
  },
  columns: {
    label: 'Columnas', icon: '▥', group: 'estructura', canvas: true,
    defaults: { cols: 2, gap: 'md' },
    fields: [
      { key: 'cols', label: 'Columnas', type: 'number', min: 1, max: 4 },
      { key: 'gap', label: 'Separación', type: 'select', options: SIZE_OPTS },
    ],
  },
  card: {
    label: 'Contenedor', icon: '▢', group: 'estructura', canvas: true,
    defaults: { tone: 'bordered', padding: 'md', href: '' },
    fields: [
      { key: 'tone', label: 'Estilo', type: 'select', options: opt(['plain', 'Sin marco'], ['bordered', 'Con borde'], ['soft', 'Fondo suave'], ['tinted', 'Fondo de color']) },
      { key: 'padding', label: 'Relleno', type: 'select', options: opt(['none', 'Ninguno'], ['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande']) },
      { key: 'href', label: 'Enlace (opcional)', type: 'url' },
    ],
  },
  repeat: {
    label: 'Repetir por cada…', icon: '↻', group: 'datos', canvas: true,
    defaults: { source: '', columns: 3, gap: 'md', empty: 'Aún no hay elementos.' },
    fields: [
      { key: 'source', label: 'Lista a repetir', type: 'path' },
      { key: 'columns', label: 'Columnas', type: 'number', min: 1, max: 6 },
      { key: 'gap', label: 'Separación', type: 'select', options: SIZE_OPTS },
      { key: 'empty', label: 'Mensaje si la lista está vacía', type: 'text' },
    ],
  },
  when: {
    label: 'Mostrar solo si…', icon: '?', group: 'datos', canvas: true,
    defaults: { cond: '', negate: false },
    fields: [
      { key: 'cond', label: 'Condición (campo o dato)', type: 'cond' },
      { key: 'negate', label: 'Invertir (mostrar si NO se cumple)', type: 'toggle' },
    ],
  },
  heading: {
    label: 'Título', icon: 'H', group: 'contenido',
    defaults: { text: 'Tu título', level: 'h2', size: 'lg', align: 'inherit', color: 'inherit' },
    fields: [
      { key: 'text', label: 'Texto', type: 'text' },
      { key: 'level', label: 'Nivel (SEO)', type: 'select', options: opt(['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['h4', 'H4']) },
      { key: 'size', label: 'Tamaño', type: 'select', options: opt(['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande'], ['xl', 'Enorme']) },
      { key: 'align', label: 'Alineación', type: 'select', options: ALIGN_OPTS },
      { key: 'color', label: 'Color', type: 'select', options: COLOR_OPTS },
    ],
  },
  text: {
    label: 'Texto', icon: 'T', group: 'contenido',
    defaults: { text: 'Escribe aquí tu texto.', size: 'md', align: 'inherit', color: 'muted', weight: 'normal', caps: false },
    fields: [
      { key: 'text', label: 'Texto', type: 'textarea' },
      { key: 'size', label: 'Tamaño', type: 'select', options: opt(['xs', 'Muy pequeño'], ['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande'], ['xl', 'Enorme']) },
      { key: 'weight', label: 'Grosor', type: 'select', options: opt(['normal', 'Normal'], ['semibold', 'Seminegrita'], ['bold', 'Negrita']) },
      { key: 'align', label: 'Alineación', type: 'select', options: ALIGN_OPTS },
      { key: 'color', label: 'Color', type: 'select', options: COLOR_OPTS },
      { key: 'caps', label: 'MAYÚSCULAS espaciadas', type: 'toggle' },
    ],
  },
  button: {
    label: 'Botón', icon: '▬', group: 'contenido',
    defaults: { label: 'Ver más', href: '/', variant: 'primary', align: 'left' },
    fields: [
      { key: 'label', label: 'Texto', type: 'text' },
      { key: 'href', label: 'Enlace', type: 'url' },
      { key: 'variant', label: 'Estilo', type: 'select', options: opt(['primary', 'Principal'], ['accent', 'Acento'], ['ghost', 'Contorno'], ['light', 'Blanco']) },
      { key: 'align', label: 'Posición', type: 'select', options: opt(['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']) },
    ],
  },
  link: {
    label: 'Enlace', icon: '🔗', group: 'contenido',
    defaults: { label: 'Enlace', href: '/', size: 'sm', color: 'inherit', dim: false, newTab: false },
    fields: [
      { key: 'label', label: 'Texto', type: 'text' },
      { key: 'href', label: 'Enlace', type: 'url' },
      { key: 'size', label: 'Tamaño', type: 'select', options: opt(['xs', 'Muy pequeño'], ['sm', 'Pequeño'], ['md', 'Medio'], ['lg', 'Grande']) },
      { key: 'color', label: 'Color', type: 'select', options: COLOR_OPTS },
      { key: 'dim', label: 'Atenuado (se aviva al pasar el cursor)', type: 'toggle' },
      { key: 'newTab', label: 'Abrir en otra pestaña', type: 'toggle' },
    ],
  },
  details: {
    label: 'Pregunta desplegable', icon: '▾', group: 'contenido',
    defaults: { summary: '¿Tu pregunta?', body: 'Tu respuesta.' },
    fields: [
      { key: 'summary', label: 'Pregunta', type: 'text' },
      { key: 'body', label: 'Respuesta', type: 'textarea' },
    ],
  },
  image: {
    label: 'Imagen', icon: '🌄', group: 'contenido',
    defaults: { src: '', alt: '', ratio: 'photo', rounded: true },
    fields: [
      { key: 'src', label: 'Imagen', type: 'image' },
      { key: 'alt', label: 'Texto alternativo (SEO)', type: 'text' },
      { key: 'ratio', label: 'Proporción', type: 'select', options: opt(['auto', 'Original'], ['video', '16:9'], ['photo', '4:3'], ['square', 'Cuadrada'], ['wide', 'Panorámica']) },
      { key: 'rounded', label: 'Bordes redondeados', type: 'toggle' },
    ],
  },
  spacer: {
    label: 'Espacio', icon: '↕', group: 'contenido',
    defaults: { size: 'md' },
    fields: [{ key: 'size', label: 'Alto', type: 'select', options: SIZE_OPTS }],
  },
};

export const VISUAL_TYPES = Object.keys(VISUAL);
export const VISUAL_GROUPS = [['estructura', 'Estructura'], ['contenido', 'Contenido'], ['datos', 'Datos']];

export const visualDefaults = (type) => structuredClone(VISUAL[type]?.defaults ?? {});

// ---------------------------------------------------------------------------------------------------------
// Saneado del árbol
// ---------------------------------------------------------------------------------------------------------
const PATH_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}(\.[A-Za-z_][A-Za-z0-9_]{0,40}){0,3}$/;
const COND_RE = /^[A-Za-z0-9_.@ "'-]{1,80}$/;
const strip = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').slice(0, max);

/** Valor limpio de UNA propiedad según su campo; undefined si no es válido (se usa el valor de partida). */
const cleanProp = (value, field) => {
  switch (field.type) {
    case 'select': return field.options.some((o) => o.value === value) ? value : undefined;
    case 'number': {
      const n = Math.trunc(Number(value));
      return Number.isFinite(n) ? Math.min(field.max ?? 1e6, Math.max(field.min ?? 0, n)) : undefined;
    }
    case 'toggle': return Boolean(value);
    case 'textarea': return strip(value, 2000);
    case 'text': case 'url': case 'image': return strip(value, 600).replace(/[\r\n]+/g, ' ');
    case 'path': { const v = String(value ?? '').trim(); return v === '' || PATH_RE.test(v) ? v : undefined; }
    case 'cond': { const v = String(value ?? '').trim(); return v === '' || COND_RE.test(v) ? v : undefined; }
    default: return undefined;
  }
};

const cleanProps = (raw, type) => {
  const spec = VISUAL[type];
  const out = {};
  for (const field of spec.fields) {
    const v = own(raw, field.key) ? cleanProp(raw[field.key], field) : undefined;
    out[field.key] = v === undefined ? spec.defaults[field.key] : v;
  }
  return out;
};

/**
 * Valida el árbol: solo tipos del catálogo, propiedades por su esquema, hijos solo en contenedores, tope de
 * elementos y de profundidad. @returns {{ visual: {nodes:object[]}|null, errors: string[] }}
 */
export const sanitizeVisual = (input) => {
  const errors = [];
  if (!input || typeof input !== 'object' || !Array.isArray(input.nodes)) return { visual: null, errors };
  let count = 0;
  const walk = (list, depth) => {
    const out = [];
    for (const raw of list) {
      const type = typeof raw?.type === 'string' ? raw.type : '';
      if (!own(VISUAL, type)) { errors.push(`Elemento desconocido descartado: ${type.slice(0, 24) || '?'}`); continue; }
      if (count >= MAX_VISUAL_NODES) { errors.push(`El diseño admite hasta ${MAX_VISUAL_NODES} elementos`); break; }
      if (depth > MAX_VISUAL_DEPTH) { errors.push(`Demasiados niveles de contenedores (máx. ${MAX_VISUAL_DEPTH})`); continue; }
      count += 1;
      const node = { type, props: cleanProps(raw.props, type) };
      if (VISUAL[type].canvas) node.children = walk(Array.isArray(raw.children) ? raw.children : [], depth + 1);
      out.push(node);
    }
    return out;
  };
  return { visual: { nodes: walk(input.nodes, 1) }, errors };
};

// ---------------------------------------------------------------------------------------------------------
// Compilación a plantilla
// ---------------------------------------------------------------------------------------------------------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
// Una variable es {{algo}}; las etiquetas de control ({{#each}}, {{/if}}, {{else}}) escritas por el usuario son texto literal.
const VAR_TOKEN = /\{\{\s*([^#/\s{}][^{}]*?)\s*\}\}/g;
const literal = (t) => esc(t).replace(/\{\{/g, '&#123;&#123;');

/** Texto del usuario → plantilla: el texto se escapa, las variables {{campo}} se conservan. */
export const inlineText = (source) => {
  const s = String(source ?? '');
  let out = '';
  let last = 0;
  for (const m of s.matchAll(VAR_TOKEN)) {
    if (m[1] === 'else') continue;
    out += literal(s.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + literal(s.slice(last));
};

const soleVar = (s) => {
  const m = /^\{\{\s*([A-Za-z_@][A-Za-z0-9_.@]*)\s*\}\}$/.exec(String(s ?? '').trim());
  return m ? m[1] : null;
};

const compileNode = (n) => {
  const p = n.props;
  const kids = () => (n.children ?? []).map(compileNode).join('\n');
  switch (n.type) {
    case 'section':
      return `<section class="${visualClass.section(p)}"><div class="${visualClass.sectionInner(p)}">\n${kids()}\n</div></section>`;
    case 'columns':
      return `<div class="${visualClass.columns(p)}">\n${kids()}\n</div>`;
    case 'card': {
      const tag = p.href ? 'a' : 'div';
      return `<${tag}${p.href ? ` href="${inlineText(p.href)}"` : ''} class="${visualClass.card(p)}">\n${kids()}\n</${tag}>`;
    }
    case 'repeat': {
      const empty = p.empty ? `<p class="${visualClass.repeatEmpty()}">${inlineText(p.empty)}</p>` : '';
      if (!p.source) return `<div class="${visualClass.repeat(p)}">${empty}</div>`;
      return `<div class="${visualClass.repeat(p)}">{{#each ${p.source}}}<div class="${visualClass.repeatItem()}">\n${kids()}\n</div>{{else}}${empty}{{/each}}</div>`;
    }
    case 'when': {
      if (!p.cond) return kids();
      const tag = p.negate ? 'unless' : 'if';
      return `{{#${tag} ${p.cond}}}\n${kids()}\n{{/${tag}}}`;
    }
    case 'heading': {
      const level = ['h1', 'h2', 'h3', 'h4'].includes(p.level) ? p.level : 'h2';
      return `<${level} class="${visualClass.heading(p)}">${inlineText(p.text)}</${level}>`;
    }
    case 'text':
      return `<p class="${visualClass.text(p)}">${inlineText(p.text)}</p>`;
    case 'button':
      return `<div class="${visualClass.buttonRow(p)}"><a href="${inlineText(p.href)}" class="${visualClass.button(p)}">${inlineText(p.label)}</a></div>`;
    case 'link':
      return `<a href="${inlineText(p.href)}"${p.newTab ? ' target="_blank"' : ''} class="${visualClass.link(p)}">${inlineText(p.label)}</a>`;
    case 'details':
      return `<details class="${visualClass.details()}"><summary class="${visualClass.detailsSummary()}">${inlineText(p.summary)}</summary><p class="${visualClass.detailsBody()}">${inlineText(p.body)}</p></details>`;
    case 'image': {
      const img = `<img src="${inlineText(p.src)}" alt="${inlineText(p.alt)}" class="${visualClass.image(p)}">`;
      const placeholder = `<div class="${visualClass.imageEmpty(p)}">Imagen</div>`;
      if (!p.src) return placeholder;
      const v = soleVar(p.src);
      return v ? `{{#if ${v}}}${img}{{else}}${placeholder}{{/if}}` : img;
    }
    case 'spacer':
      return `<div class="${visualClass.spacer(p)}"></div>`;
    default:
      return '';
  }
};

/** Árbol saneado → HTML con plantilla. Determinista: cliente y servidor generan exactamente lo mismo. */
export const compileVisual = (visual) => (visual?.nodes ?? []).map(compileNode).join('\n');

// ---------------------------------------------------------------------------------------------------------
// Variables disponibles para el diseño
// ---------------------------------------------------------------------------------------------------------
const STORE_VARS = [
  ['store.name', 'Nombre del comercio'], ['store.slogan', 'Eslogan'], ['store.phone', 'Teléfono'], ['store.whatsapp', 'WhatsApp'],
  ['store.email', 'Correo'], ['store.currency', 'Moneda'],
];

/**
 * Variables que puede usar el diseño de un bloque:
 *   scalars  valores sueltos (campos del bloque + datos del comercio)
 *   lists    listas repetibles, cada una con las variables de sus elementos (`itemVars`)
 * `kind` 'custom' usa `fields`; 'override' usa los valores de partida del bloque predeterminado `blockName`.
 */
export const visualVariables = ({ kind, blockName, fields = [], queries = [] }) => {
  const scalars = [];
  const lists = [];
  if (kind === 'override') {
    for (const [key, value] of Object.entries(BLOCKS[blockName]?.defaults ?? {})) {
      const spec = BLOCKS[blockName].fields.find((f) => f.key === key);
      if (Array.isArray(value)) lists.push({ path: key, label: spec?.label ?? key, itemVars: (spec?.of ?? []).map((s) => ({ path: s.key, label: s.label })) });
      else scalars.push({ path: key, label: spec?.label ?? key });
    }
  } else {
    for (const f of fields) scalars.push({ path: f.key, label: f.label || f.key });
  }
  for (const q of queries) {
    const model = MODELS[q.model];
    if (!model) continue;
    lists.push({ path: q.id, label: `${model.label} (${q.id})`, itemVars: Object.entries(model.fields).map(([path, f]) => ({ path, label: f.label })) });
  }
  const store = STORE_VARS.map(([path, label]) => ({ path, label }));
  lists.push({ path: 'store.social', label: 'Redes sociales', itemVars: [{ path: 'name', label: 'Red' }, { path: 'url', label: 'Enlace' }] });
  return { scalars, store, lists };
};

// ---------------------------------------------------------------------------------------------------------
// Puntos de partida
// ---------------------------------------------------------------------------------------------------------
const el = (type, props = {}, children) => ({ type, props: { ...visualDefaults(type), ...props }, ...(VISUAL[type].canvas ? { children: children ?? [] } : {}) });
const when = (cond, ...children) => el('when', { cond }, children);

export const blankVisual = () => ({
  nodes: [el('section', {}, [
    el('heading', { text: 'Tu título' }),
    el('text', { text: 'Escribe aquí tu texto. Puedes usar datos de la tienda, por ejemplo {{store.name}}.' }),
  ])],
});

/** Versión visual de los bloques predeterminados que se pueden personalizar (mismo aspecto que DEFAULT_TEMPLATES). */
export const VISUAL_STARTERS = {
  Hero: () => ({ nodes: [el('section', { paddingY: 'lg' }, [el('columns', { cols: 2, gap: 'lg' }, [
    el('card', { tone: 'plain', padding: 'none' }, [
      when('eyebrow', el('text', { text: '{{eyebrow}}', size: 'xs', color: 'primary', weight: 'bold', caps: true })),
      el('heading', { text: '{{title}}', level: 'h1', size: 'xl' }),
      when('subtitle', el('text', { text: '{{subtitle}}', size: 'lg' })),
      when('ctaLabel', el('button', { label: '{{ctaLabel}}', href: '{{ctaHref}}' })),
      when('secondaryLabel', el('button', { label: '{{secondaryLabel}}', href: '{{secondaryHref}}', variant: 'ghost' })),
    ]),
    el('image', { src: '{{imageUrl}}', alt: '{{title}}' }),
  ])])] }),
  Banner: () => ({ nodes: [el('section', { bg: 'primary', paddingY: 'sm', align: 'center' }, [
    el('text', { text: '{{text}}', weight: 'semibold', color: 'inherit', align: 'center' }),
    when('ctaLabel', el('button', { label: '{{ctaLabel}}', href: '{{ctaHref}}', variant: 'light', align: 'center' })),
  ])] }),
  RichText: () => ({ nodes: [el('section', { maxWidth: 'md' }, [
    when('heading', el('heading', { text: '{{heading}}' })),
    el('text', { text: '{{body}}' }),
  ])] }),
  Features: () => ({ nodes: [el('section', {}, [
    when('title', el('heading', { text: '{{title}}', align: 'center' })),
    el('repeat', { source: 'items', columns: 3 }, [el('card', { tone: 'bordered', padding: 'md' }, [
      el('text', { text: '{{icon}}', size: 'xl' }),
      el('heading', { text: '{{title}}', level: 'h3', size: 'sm' }),
      el('text', { text: '{{text}}', size: 'sm' }),
    ])]),
  ])] }),
  CategoryList: () => ({ nodes: [el('section', { paddingY: 'sm' }, [
    when('title', el('heading', { text: '{{title}}' })),
    el('repeat', { source: 'categorias', columns: 4, gap: 'sm', empty: 'Aún no hay categorías.' }, [
      el('card', { tone: 'soft', padding: 'md', href: '{{url}}' }, [el('text', { text: '{{icon}} {{name}}', color: 'text', weight: 'semibold' })]),
    ]),
  ])] }),
  ProductGrid: () => ({ nodes: [el('section', {}, [
    when('title', el('heading', { text: '{{title}}' })),
    when('subtitle', el('text', { text: '{{subtitle}}', size: 'sm' })),
    el('repeat', { source: 'productos', columns: 4, gap: 'sm', empty: 'Aún no hay productos.' }, [
      el('card', { tone: 'bordered', padding: 'none', href: '{{url}}' }, [
        el('image', { src: '{{imageUrl}}', alt: '{{name}}', ratio: 'square', rounded: false }),
        el('card', { tone: 'plain', padding: 'sm' }, [
          el('text', { text: '{{name}}', size: 'sm', color: 'text', weight: 'semibold' }),
          el('text', { text: '{{money price}}', color: 'primary', weight: 'bold' }),
          el('text', { text: '{{bs price}}', size: 'xs' }),
        ]),
      ]),
    ]),
  ])] }),
  Faq: () => ({ nodes: [el('section', { maxWidth: 'md' }, [
    when('title', el('heading', { text: '{{title}}' })),
    el('repeat', { source: 'items', columns: 1, gap: 'sm', empty: '' }, [el('details', { summary: '{{q}}', body: '{{a}}' })]),
  ])] }),
  Footer: () => ({ nodes: [
    el('section', { bg: 'dark', maxWidth: 'xl' }, [el('columns', { cols: 3, gap: 'lg' }, [
      el('card', { tone: 'plain', padding: 'none' }, [
        el('text', { text: '{{brand}}', size: 'lg', weight: 'bold', color: 'inherit' }),
        when('tagline', el('text', { text: '{{tagline}}', size: 'sm', color: 'soft' })),
      ]),
      el('card', { tone: 'plain', padding: 'none' }, [
        el('repeat', { source: 'links', columns: 1, gap: 'sm', empty: '' }, [el('link', { label: '{{label}}', href: '{{href}}', dim: true })]),
      ]),
      el('card', { tone: 'plain', padding: 'none' }, [
        when('store.whatsapp', el('link', { label: 'WhatsApp: +{{store.whatsapp}}', href: 'https://wa.me/{{store.whatsapp}}', dim: true })),
        when('store.phone', el('text', { text: 'Tel: {{store.phone}}', size: 'sm', color: 'soft' })),
        when('showSocial', el('repeat', { source: 'store.social', columns: 1, gap: 'sm', empty: '' }, [el('link', { label: '{{name}}', href: '{{url}}', dim: true, newTab: true })])),
      ]),
    ])]),
    when('legal', el('section', { bg: 'dark', paddingY: 'sm', align: 'center' }, [el('text', { text: '{{legal}}', size: 'xs', color: 'soft', align: 'center' })])),
  ] }),
  RateBadge: () => ({ nodes: [el('section', { paddingY: 'sm', align: 'center' }, [
    el('text', { text: '{{label}}: Bs {{rate store.rates.USD}}', weight: 'semibold', color: 'text', align: 'center' }),
  ])] }),
  Image: () => ({ nodes: [el('section', { paddingY: 'sm', maxWidth: 'xl' }, [
    el('image', { src: '{{src}}', alt: '{{alt}}', ratio: 'auto' }),
    when('caption', el('text', { text: '{{caption}}', size: 'sm', align: 'center' })),
  ])] }),
  WhatsAppCta: () => ({ nodes: [el('section', { maxWidth: 'md', align: 'center' }, [
    el('heading', { text: '{{title}}', align: 'center' }),
    when('store.whatsapp', el('button', { label: '{{label}}', href: 'https://wa.me/{{store.whatsapp}}?text={{encode message}}', align: 'center' })),
  ])] }),
};
