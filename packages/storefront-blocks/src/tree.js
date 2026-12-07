// Árbol de Craft.js: construcción, validación y sanitizado. Sin React.
//
// Formato serializado de Craft.js (query.serialize()):
//   { ROOT: { type:{resolvedName}, isCanvas, props, displayName, custom, hidden, nodes:[ids], linkedNodes:{} },
//     n1:   { ..., parent:'ROOT' }, ... }
// El guardado del editor pasa por `sanitizeTree` en la API: lo que llega al navegador de un visitante
// ya fue filtrado (solo bloques conocidos, solo propiedades del esquema, solo URLs seguras).
import { BLOCKS, defaultPropsOf, fieldsOf, isCanvasBlock } from './meta.js';
import { sanitizeCss, sanitizeHtml } from './sanitize.js';
import { cleanValues } from './blockdef.js';

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_NODES = 300;
const MAX_TEXT = 4000;
const MAX_LIST = 60;

/** Descripción compacta de una plantilla: node('Hero', {title}) o node('Section', {}, [hijos]). */
export const node = (type, props = {}, children = []) => ({ type, props, children });

/** Convierte la descripción compacta en el JSON serializado de Craft.js (ids determinísticos n1, n2…). */
export const buildTree = (rootChildren) => {
  const nodes = {};
  let counter = 0;
  const make = (def, parent) => {
    const id = `n${++counter}`;
    nodes[id] = {
      type: { resolvedName: def.type },
      isCanvas: isCanvasBlock(def.type),
      props: { ...defaultPropsOf(def.type), ...def.props },
      displayName: BLOCKS[def.type]?.label ?? def.type,
      custom: {},
      hidden: false,
      parent,
      nodes: [],
      linkedNodes: {},
    };
    nodes[id].nodes = (def.children ?? []).map((child) => make(child, id));
    return id;
  };
  const rootNodes = rootChildren.map((def) => make(def, 'ROOT'));
  nodes.ROOT = {
    type: { resolvedName: 'Page' },
    isCanvas: true,
    props: {},
    displayName: 'Página',
    custom: {},
    hidden: false,
    nodes: rootNodes,
    linkedNodes: {},
  };
  return nodes;
};

/** Árbol vacío válido (página en blanco). */
export const emptyTree = () => buildTree([]);

// ---------------------------------------------------------------------------------------------------------
// Sanitizado
// ---------------------------------------------------------------------------------------------------------

/** Solo http(s), mailto, tel, rutas relativas y anclas. Cualquier otro esquema (javascript:, data:) se descarta. */
export const safeUrl = (value) => {
  const v = String(value ?? '').trim().slice(0, 1000);
  if (!v) return '';
  if (v.startsWith('/') && !v.startsWith('//')) return v;
  if (v.startsWith('#')) return v;
  try {
    const u = new URL(v);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(u.protocol) ? v : '';
  } catch {
    return '';
  }
};

const clampNumber = (value, field) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(field.max ?? Number.MAX_SAFE_INTEGER, Math.max(field.min ?? -Number.MAX_SAFE_INTEGER, n));
};

const cleanValue = (value, field) => {
  switch (field.type) {
    case 'text':
      return String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
    case 'textarea':
      return String(value ?? '').replace(/\u0000/g, '').slice(0, MAX_TEXT);
    case 'number':
      return clampNumber(value, field);
    case 'toggle':
      return Boolean(value);
    case 'select':
      return field.options.some((o) => o.value === value) ? value : undefined;
    case 'code':
      // El código del comerciante pasa SIEMPRE por el sanitizador (ver sanitize.js): nunca se guarda ni se sirve tal cual.
      return field.lang === 'html' ? sanitizeHtml(value).html : sanitizeCss(value).css;
    case 'image':
    case 'url':
      return safeUrl(value);
    case 'list':
      return Array.isArray(value) ? value.slice(0, MAX_LIST).map((item) => cleanProps(item, field.of)) : [];
    default:
      return undefined;
  }
};

const cleanProps = (props, fields) => {
  const out = {};
  for (const field of fields) {
    if (props && Object.prototype.hasOwnProperty.call(props, field.key)) {
      const v = cleanValue(props[field.key], field);
      if (v !== undefined) out[field.key] = v;
    }
  }
  return out;
};

/**
 * Valida y limpia un árbol enviado por el editor. Devuelve { tree, errors }.
 *  - exige ROOT de tipo Page; descarta bloques desconocidos, ids raros y referencias colgantes;
 *  - los bloques que no son contenedores no pueden tener hijos;
 *  - limita el tamaño (MAX_NODES) y filtra las propiedades por el esquema de cada bloque.
 */
export const sanitizeTree = (input, ctx = {}) => {
  const errors = [];
  const defs = ctx.blocks ?? {}; // { block_key: definición saneada } de los bloques propios del comercio
  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { tree: emptyTree(), errors: ['JSON inválido'] };
    }
  }
  if (!raw || typeof raw !== 'object' || !raw.ROOT || raw.ROOT?.type?.resolvedName !== 'Page') {
    return { tree: emptyTree(), errors: ['Falta el nodo ROOT de tipo Page'] };
  }

  const tree = {};
  let count = 0;
  const visit = (id, parent, depth) => {
    if (!ID_RE.test(id) || !raw[id] || tree[id] || count >= MAX_NODES || depth > 12) {
      errors.push(`Nodo descartado: ${id}`);
      return false;
    }
    const src = raw[id];
    const name = src?.type?.resolvedName;
    if (id !== 'ROOT' && (!BLOCKS[name] || BLOCKS[name].root)) {
      errors.push(`Bloque desconocido: ${name}`);
      return false;
    }
    let props;
    if (name === 'Custom') {
      const key = String(src.props?.block ?? '');
      const def = Object.prototype.hasOwnProperty.call(defs, key) ? defs[key] : null;
      if (!def) { errors.push(`Bloque propio desconocido: ${key.slice(0, 40)}`); return false; }
      props = { block: key, values: cleanValues(src.props?.values, def.fields ?? []), ...cleanProps(src.props ?? {}, fieldsOf(name)) };
    } else {
      props = cleanProps(src.props ?? {}, fieldsOf(name));
    }
    count += 1;
    const meta = BLOCKS[name];
    tree[id] = {
      type: { resolvedName: name },
      isCanvas: Boolean(meta.canvas),
      props,
      displayName: meta.label,
      custom: {},
      hidden: Boolean(src.hidden),
      ...(parent ? { parent } : {}),
      nodes: [],
      linkedNodes: {},
    };
    if (meta.canvas) {
      for (const childId of Array.isArray(src.nodes) ? src.nodes : []) {
        if (visit(childId, id, depth + 1)) tree[id].nodes.push(childId);
      }
    }
    return true;
  };
  visit('ROOT', undefined, 0);
  return { tree, errors };
};

/** Cuenta bloques de un tipo (útil para chequeos y pruebas). */
export const countBlocks = (tree, type) => Object.values(tree).filter((n) => n.type?.resolvedName === type).length;

/** Recorre el árbol en orden de aparición. */
export const walk = (tree, fn, id = 'ROOT', depth = 0) => {
  const n = tree[id];
  if (!n) return;
  fn(n, id, depth);
  for (const child of n.nodes ?? []) walk(tree, fn, child, depth + 1);
};
