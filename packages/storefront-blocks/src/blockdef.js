// Definiciones de bloques del comerciante ("Mis bloques" y personalizaciones de bloques predeterminados).
// Una definición es DATOS: campos editables, consultas (ver query.js), plantilla HTML (ver templating.js) y CSS.
// Si se diseñó con el diseñador visual, además guarda `visual` (ver visual.js) y la plantilla se compila de ahí.
// Nada se ejecuta: la plantilla se evalúa con el motor declarativo y el HTML resultante se sanea de nuevo.
import { DEFAULT_TEMPLATES } from './defaultTemplates.js';
import { BLOCKS } from './meta.js';
import { sanitizeQueries } from './query.js';
import { sanitizeCss, sanitizeHtml, MAX_CODE_LENGTH } from './sanitize.js';
import { parseTemplate, renderTemplate } from './templating.js';
import { compileVisual, sanitizeVisual } from './visual.js';

export const BLOCK_KEY_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const MAX_FIELDS = 20;
export const MAX_OPTIONS = 20;
const FIELD_KEY_RE = /^[a-z][A-Za-z0-9_]{0,23}$/;
const RESERVED = new Set(['store', 'url', 'this', 'true', 'false', 'null', 'constructor', 'prototype', '__proto__', 'customCss']);
export const FIELD_TYPES = ['text', 'textarea', 'number', 'toggle', 'select', 'image', 'url'];

const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export const safeHref = (value) => {
  const v = String(value ?? '').trim().slice(0, 1000);
  if (!v) return '';
  if ((v.startsWith('/') && !v.startsWith('//')) || v.startsWith('#')) return v;
  try { return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(v).protocol) ? v : ''; } catch { return ''; }
};

/** Limpia el valor de UN campo de un bloque personalizado según su definición. */
export const cleanFieldValue = (value, field) => {
  switch (field.type) {
    case 'text': return str(value, 300);
    case 'textarea': return String(value ?? '').replace(/\u0000/g, '').slice(0, 4000);
    case 'number': { const n = Number(value); return Number.isFinite(n) ? Math.min(1e9, Math.max(-1e9, n)) : undefined; }
    case 'toggle': return Boolean(value);
    case 'select': return (field.options ?? []).some((o) => o.value === value) ? value : undefined;
    case 'image': case 'url': return safeHref(value);
    default: return undefined;
  }
};

export const cleanValues = (values, fields) => {
  const out = {};
  for (const f of fields) {
    const v = values && Object.prototype.hasOwnProperty.call(values, f.key) ? cleanFieldValue(values[f.key], f) : undefined;
    out[f.key] = v === undefined ? f.default : v;
  }
  return out;
};

const cleanFields = (list, errors) => {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list.slice(0, MAX_FIELDS) : []) {
    const key = String(raw?.key ?? '');
    if (!FIELD_KEY_RE.test(key) || RESERVED.has(key) || seen.has(key)) { errors.push(`Campo descartado: ${key.slice(0, 24)}`); continue; }
    const type = FIELD_TYPES.includes(raw.type) ? raw.type : 'text';
    const field = { key, label: str(raw.label, 60) || key, type };
    if (type === 'select') {
      field.options = (Array.isArray(raw.options) ? raw.options : []).slice(0, MAX_OPTIONS)
        .map((o) => ({ value: str(o?.value, 60), label: str(o?.label ?? o?.value, 60) })).filter((o) => o.value);
      if (!field.options.length) { errors.push(`El campo ${key} necesita opciones`); continue; }
    }
    if (type === 'number') { if (Number.isFinite(Number(raw.min))) field.min = Number(raw.min); if (Number.isFinite(Number(raw.max))) field.max = Number(raw.max); }
    const d = cleanFieldValue(raw.default, field);
    field.default = d === undefined ? (type === 'toggle' ? false : type === 'number' ? 0 : '') : d;
    seen.add(key);
    out.push(field);
  }
  return out;
};

/**
 * Valida una definición completa. `kind`: 'custom' (bloque nuevo, define sus campos) u 'override' (reemplaza la
 * presentación de un bloque predeterminado, que conserva sus propios campos).
 * Devuelve { def, errors }; si la plantilla no compila, errors lo dice y el guardado se rechaza.
 */
export const sanitizeBlockDef = (input, { kind = 'custom' } = {}) => {
  const errors = [];
  const src = input && typeof input === 'object' ? input : {};
  // Diseño visual: el HTML se COMPILA siempre desde el árbol (el que llegue en `html` se ignora), así que lo guardado
  // y lo que se publica no pueden divergir ni colar marcado que el diseñador no genera.
  const { visual, errors: vErrors } = sanitizeVisual(src.visual);
  errors.push(...vErrors);
  const html = visual ? compileVisual(visual) : String(src.html ?? '').replace(/\u0000/g, '').slice(0, MAX_CODE_LENGTH);
  const parsed = parseTemplate(html);
  if (!parsed.ok) errors.push(parsed.error);
  const { queries, errors: qErrors } = sanitizeQueries(src.queries);
  errors.push(...qErrors);
  const def = {
    fields: kind === 'custom' ? cleanFields(src.fields, errors) : [],
    queries,
    html,
    css: sanitizeCss(src.css).css,
    ...(visual ? { visual } : {}),
  };
  return { def, errors, valid: parsed.ok };
};

export const BLOCK_KINDS = ['custom', 'override'];
/** Un override solo puede apuntar a un bloque predeterminado con plantilla de partida (no a los estructurales). */
export const canOverride = (key) => Object.prototype.hasOwnProperty.call(DEFAULT_TEMPLATES, key) && Boolean(BLOCKS[key]);

/**
 * Datos visibles para la plantilla de un bloque: sus valores (props), el resultado de cada consulta por id,
 * `store` (nombre, moneda, tasas…) y `url` (query string de la visita).
 */
export const templateData = ({ props = {}, results = {}, store = {}, url = {} }) => {
  const data = Object.create(null);
  for (const [k, v] of Object.entries(props)) if (!RESERVED.has(k)) data[k] = v;
  for (const [k, v] of Object.entries(results)) data[k] = v;
  data.store = store;
  data.url = url;
  return data;
};

/** Renderiza la plantilla y sanea el HTML resultante. Siempre devuelve HTML seguro (vacío si hay error). */
export const renderBlockHtml = (def, ctx) => {
  const { html, error } = renderTemplate(def.html, templateData(ctx));
  if (error) return { html: '', error };
  return { html: sanitizeHtml(html).html, error: null };
};

/** Valores de un nodo Custom: props limpias por la definición. */
export const customProps = (node, def) => cleanValues(node?.values ?? {}, def?.fields ?? []);

/** Subconjunto de la tienda que ve una plantilla (sin teléfonos de clientes ni datos internos). */
export const templateStore = (store) => ({
  name: store?.tenant?.name ?? '',
  slug: store?.tenant?.slug ?? '',
  phone: store?.tenant?.phone ?? '',
  slogan: store?.settings?.slogan ?? '',
  whatsapp: store?.settings?.whatsappNumber ?? '',
  email: store?.tenant?.email ?? '',
  social: Object.entries(store?.settings?.socialLinks ?? {}).slice(0, 10).map(([name, url]) => ({ name, url })),
  currency: store?.currency ?? 'USD',
  rates: store?.rates ?? {},
});
