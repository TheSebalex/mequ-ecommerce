// Motor de plantillas de los bloques personalizados. NO ejecuta código: es un lenguaje declarativo mínimo.
//
//   {{campo}} {{store.name}} {{item.price}}        valor escapado (siempre HTML-escapado; no existe el modo "sin escapar")
//   {{money price}} {{bs price}} {{upper name}}    ayudantes de formato (lista cerrada, ver HELPERS)
//   {{#each products}} … {{this.name}} {{@index}} … {{else}} vacío {{/each}}
//   {{#if cond}} … {{else}} … {{/if}}   {{#unless cond}} … {{/unless}}      cond: ruta o ayudante (eq, ne, gt, gte, lt, lte, and, or, not)
//
// Seguridad: las rutas solo leen PROPIEDADES PROPIAS de objetos de datos (nunca la cadena de prototipos: no hay
// __proto__, constructor ni funciones), los límites de tamaño/iteraciones/profundidad acotan el costo y el resultado
// se vuelve a sanear como HTML (sanitize.js) antes de llegar al navegador.
import { formatMoney } from './format.js';

export const MAX_TEMPLATE = 20_000;
export const MAX_OUTPUT = 200_000;
export const MAX_EACH = 60;
export const MAX_NESTING = 3;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ESC[c]);
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]{0,40}|\d{1,4})$/;
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

const toText = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : '';
  if (typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  return ''; // objetos y listas no se imprimen
};

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const HELPERS = {
  money: (a, scope) => (num(a[0]) === null ? '' : formatMoney(num(a[0]), toText(a[1]) || scope.root?.store?.currency || 'USD')),
  // Precio en bolívares a la tasa del comercio (store.rates.<moneda de precios>)
  bs: (a, scope) => {
    const rate = num(scope.root?.store?.rates?.[scope.root?.store?.currency ?? 'USD']);
    return num(a[0]) === null || !rate ? '' : formatMoney(num(a[0]) * rate, 'VES');
  },
  rate: (a) => (num(a[0]) === null ? '' : new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(num(a[0]))),
  number: (a) => (num(a[0]) === null ? '' : new Intl.NumberFormat('es-VE', { maximumFractionDigits: Math.min(Math.max(num(a[1]) ?? 0, 0), 6) }).format(num(a[0]))),
  date: (a) => {
    const d = new Date(toText(a[0]));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-VE', { day: 'numeric', month: 'long', year: 'numeric' });
  },
  encode: (a) => encodeURIComponent(toText(a[0])),
  upper: (a) => toText(a[0]).toUpperCase(),
  lower: (a) => toText(a[0]).toLowerCase(),
  truncate: (a) => {
    const t = toText(a[0]);
    const n = Math.min(Math.max(num(a[1]) ?? 80, 1), 500);
    return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t;
  },
  default: (a) => (toText(a[0]) !== '' ? a[0] : a[1]),
  eq: (a) => a[0] === a[1] || (num(a[0]) !== null && num(a[0]) === num(a[1])) || toText(a[0]) === toText(a[1]),
  ne: (a) => !HELPERS.eq(a),
  gt: (a) => num(a[0]) !== null && num(a[1]) !== null && num(a[0]) > num(a[1]),
  gte: (a) => num(a[0]) !== null && num(a[1]) !== null && num(a[0]) >= num(a[1]),
  lt: (a) => num(a[0]) !== null && num(a[1]) !== null && num(a[0]) < num(a[1]),
  lte: (a) => num(a[0]) !== null && num(a[1]) !== null && num(a[0]) <= num(a[1]),
  and: (a) => a.every(Boolean),
  or: (a) => a.some(Boolean),
  not: (a) => !a[0],
};
export const HELPER_NAMES = Object.keys(HELPERS);

// ---- análisis ---------------------------------------------------------------------------------------------
const splitArgs = (src) => [...src.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => (m[1] !== undefined ? { lit: m[1] } : m[2] !== undefined ? { lit: m[2] } : { raw: m[3] }));

/** @returns {{ok:true, ast:object[]}|{ok:false, error:string}} */
export const parseTemplate = (source) => {
  const text = String(source ?? '');
  if (text.length > MAX_TEMPLATE) return { ok: false, error: `La plantilla supera ${MAX_TEMPLATE} caracteres` };
  const root = [];
  const stack = [{ type: 'root', body: root }];
  let last = 0;
  const top = () => stack[stack.length - 1];
  const pushText = (t) => t && top().body.push({ type: 'text', value: t });
  for (const m of text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    pushText(text.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = m[1];
    const open = /^#(each|if|unless)\s+(.+)$/.exec(tag);
    if (open) {
      if (stack.length > MAX_NESTING + 1) return { ok: false, error: `Demasiado anidamiento (máx. ${MAX_NESTING})` };
      const node = { type: open[1], args: splitArgs(open[2]), body: [], otherwise: null };
      top().body.push(node);
      stack.push({ ...node, body: node.body, ref: node });
    } else if (/^\/(each|if|unless)$/.test(tag)) {
      const closing = tag.slice(1);
      if (stack.length < 2 || top().type !== closing) return { ok: false, error: `Falta abrir {{#${closing}}} antes de cerrarlo` };
      stack.pop();
    } else if (tag === 'else') {
      if (stack.length < 2 || top().ref.otherwise) return { ok: false, error: '{{else}} fuera de lugar' };
      top().ref.otherwise = [];
      top().body = top().ref.otherwise;
    } else if (tag.startsWith('#') || tag.startsWith('/')) {
      return { ok: false, error: `Etiqueta no reconocida: {{${tag}}}` };
    } else if (tag) {
      top().body.push({ type: 'var', args: splitArgs(tag) });
    }
  }
  pushText(text.slice(last));
  if (stack.length !== 1) return { ok: false, error: `Falta cerrar {{/${top().type}}}` };
  return { ok: true, ast: root };
};

// ---- evaluación -------------------------------------------------------------------------------------------
const lookup = (frames, rootData, name) => {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const item = frames[i].item;
    if (own(item, name)) return item[name];
  }
  return own(rootData, name) ? rootData[name] : undefined;
};

const resolvePath = (path, frames, rootData) => {
  const parts = path.split('.');
  if (parts.some((p) => FORBIDDEN.has(p) || !(SEGMENT.test(p) || p === 'this' || /^@(index|first|last|count)$/.test(p)))) return undefined;
  let cur;
  const [head, ...rest] = parts;
  if (head === 'this') cur = frames.length ? frames[frames.length - 1].item : rootData;
  else if (head.startsWith('@')) {
    const f = frames[frames.length - 1];
    if (!f) return undefined;
    cur = { '@index': f.index, '@first': f.index === 0, '@last': f.index === f.count - 1, '@count': f.count }[head];
  } else cur = lookup(frames, rootData, head);
  for (const seg of rest) {
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[Number(seg)];
    else if (own(cur, seg)) cur = cur[seg];
    else return undefined;
  }
  return cur;
};

const evalArg = (arg, frames, rootData) => {
  if ('lit' in arg) return arg.lit;
  const raw = arg.raw;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  return resolvePath(raw, frames, rootData);
};

const evalExpr = (args, frames, rootData) => {
  if (!args.length) return undefined;
  const first = args[0];
  if (first.raw && own(HELPERS, first.raw) && Object.prototype.hasOwnProperty.call(HELPERS, first.raw)) {
    const values = args.slice(1).map((a) => evalArg(a, frames, rootData));
    return HELPERS[first.raw](values, { root: rootData });
  }
  return evalArg(first, frames, rootData);
};

const truthy = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v) && v !== 'false' && v !== '0');

/**
 * Renderiza una plantilla con datos. `data` es un objeto plano (propiedades del bloque, `store`, resultados de las
 * consultas por id, `url`). Devuelve { html, error } (error => html '').
 */
export const renderTemplate = (source, data) => {
  const parsed = parseTemplate(source);
  if (!parsed.ok) return { html: '', error: parsed.error };
  let out = '';
  let budget = 5000; // nodos evaluados: acota plantillas hostiles (each anidados)
  const run = (nodes, frames) => {
    for (const n of nodes) {
      if (out.length > MAX_OUTPUT || (budget -= 1) < 0) return;
      if (n.type === 'text') out += n.value;
      else if (n.type === 'var') out += esc(toText(evalExpr(n.args, frames, data)));
      else if (n.type === 'if' || n.type === 'unless') {
        const ok = truthy(evalExpr(n.args, frames, data));
        run((n.type === 'if' ? ok : !ok) ? n.body : n.otherwise ?? [], frames);
      } else if (n.type === 'each') {
        const list = evalExpr(n.args, frames, data);
        if (!Array.isArray(list) || !list.length) run(n.otherwise ?? [], frames);
        else {
          const items = list.slice(0, MAX_EACH);
          items.forEach((item, index) => run(n.body, [...frames, { item, index, count: items.length }]));
        }
      }
    }
  };
  run(parsed.ast, []);
  return { html: out.slice(0, MAX_OUTPUT), error: null };
};
