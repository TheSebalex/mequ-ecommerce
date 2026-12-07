// Consultas de los bloques personalizados: se describen como DATOS (modelo + filtros anidados + orden + límite),
// nunca como SQL. `sanitizeQuery` es la única puerta de entrada: lo que no está en la lista cerrada de
// datamodels.js se descarta, así el compilador del servidor solo ve estructuras conocidas.
//
// Forma:
//   { id:'ofertas', model:'products', limit:8, sort:[{field:'price', dir:'asc'}],
//     filter:{ type:'group', op:'and', not:false, items:[
//        { type:'cond', field:'onSale', cmp:'eq', value:true },
//        { type:'group', op:'or', items:[ {type:'cond', field:'categorySlug', cmp:'eq', value:{url:'cat'}}, … ] } ] } }
//
// Un valor es un literal o una referencia resuelta al renderizar: {prop:'campo'} (valor del bloque), {url:'param'}
// (query string de la visita) o {parent:'campo'} (fila de la consulta padre, para consultas anidadas).
import { COMPARATORS, MODELS, fieldType, isFilterable, isSortable } from './datamodels.js';

export const MAX_QUERIES = 4;
export const MAX_DEPTH = 4;
export const MAX_CONDITIONS = 25;
export const MAX_LIMIT = 60;
const ID_RE = /^[a-z][A-Za-z0-9_]{0,23}$/;
const REF_KEYS = ['prop', 'url', 'parent'];
const REF_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,31}$/;
const RESERVED_IDS = new Set(['store', 'url', 'this', 'true', 'false', 'null', 'constructor', 'prototype', '__proto__']);

const cleanLiteral = (v, type) => {
  if (type === 'number') { const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) ? n : undefined; }
  if (type === 'boolean') return v === true || v === 'true' ? true : v === false || v === 'false' ? false : undefined;
  if (type === 'date') { const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); }
  return typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 200) : undefined;
};

const cleanRef = (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const key = REF_KEYS.find((k) => typeof v[k] === 'string');
  return key && REF_NAME.test(v[key]) ? { [key]: v[key] } : undefined;
};

const cleanValue = (v, type, cmp) => {
  const ref = cleanRef(v);
  if (ref) return ref;
  if (cmp === 'isNull' || cmp === 'notNull') return null;
  if (cmp === 'in' || cmp === 'between') {
    const list = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => (typeof x === 'string' ? x.trim() : x));
    const items = list.map((x) => cleanRef(x) ?? cleanLiteral(x, type)).filter((x) => x !== undefined).slice(0, cmp === 'between' ? 2 : 30);
    return cmp === 'between' ? (items.length === 2 ? items : undefined) : items.length ? items : undefined;
  }
  return cleanLiteral(v, type);
};

/** Limpia un filtro (grupo anidado). Devuelve { filter, conditions }. */
const cleanGroup = (input, model, depth, budget, errors) => {
  const group = { type: 'group', op: input?.op === 'or' ? 'or' : 'and', not: Boolean(input?.not), items: [] };
  if (depth > MAX_DEPTH) { errors.push(`Filtros demasiado anidados (máx. ${MAX_DEPTH})`); return group; }
  for (const item of Array.isArray(input?.items) ? input.items : []) {
    if (budget.left <= 0) { errors.push(`Máximo ${MAX_CONDITIONS} condiciones por consulta`); break; }
    if (item?.type === 'group') {
      group.items.push(cleanGroup(item, model, depth + 1, budget, errors));
    } else if (item?.type === 'cond') {
      const type = fieldType(model, item.field);
      if (!type || !isFilterable(model, item.field)) { errors.push(`Campo no filtrable: ${String(item.field).slice(0, 30)}`); continue; }
      if (!COMPARATORS[type].includes(item.cmp)) { errors.push(`Comparador no válido para ${item.field}: ${String(item.cmp).slice(0, 20)}`); continue; }
      const value = cleanValue(item.value, type, item.cmp);
      if (value === undefined) { errors.push(`Valor no válido en ${item.field}`); continue; }
      budget.left -= 1;
      group.items.push({ type: 'cond', field: item.field, cmp: item.cmp, value });
    }
  }
  return group;
};

/** Valida una consulta. Devuelve { query, errors } o { query:null, errors } si no es utilizable. */
export const sanitizeQuery = (input) => {
  const errors = [];
  if (!input || typeof input !== 'object' || !MODELS[input.model] || !ID_RE.test(String(input.id ?? '')) || RESERVED_IDS.has(input.id)) {
    return { query: null, errors: ['Consulta sin modelo o identificador válido'] };
  }
  const model = input.model;
  const budget = { left: MAX_CONDITIONS };
  const sort = (Array.isArray(input.sort) ? input.sort : [])
    .filter((s) => isSortable(model, s?.field))
    .slice(0, 3)
    .map((s) => ({ field: s.field, dir: s.dir === 'desc' ? 'desc' : 'asc' }));
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(input.limit)) || 12));
  const query = {
    id: input.id,
    model,
    filter: cleanGroup(input.filter, model, 0, budget, errors),
    sort: sort.length ? sort : MODELS[model].defaultSort,
    limit,
  };
  if (input.parent && typeof input.parent === 'object' && ID_RE.test(String(input.parent.query ?? ''))) {
    // Consulta anidada: se ejecuta una vez por fila de la consulta padre (que puede referirse con {parent:'campo'}).
    query.parent = { query: input.parent.query };
  }
  return { query, errors };
};

/** Valida el conjunto de consultas de un bloque (ids únicos, padres existentes y sin ciclos). */
export const sanitizeQueries = (list) => {
  const errors = [];
  const out = [];
  const ids = new Set();
  for (const raw of Array.isArray(list) ? list.slice(0, MAX_QUERIES) : []) {
    const { query, errors: e } = sanitizeQuery(raw);
    errors.push(...e);
    if (!query || ids.has(query.id)) { if (query) errors.push(`Identificador repetido: ${query.id}`); continue; }
    ids.add(query.id);
    out.push(query);
  }
  // el padre debe estar definido ANTES (orden de ejecución) y ser distinto de la propia consulta
  const seen = new Set();
  for (const q of out) {
    if (q.parent && (!seen.has(q.parent.query) || q.parent.query === q.id)) { errors.push(`La consulta ${q.id} depende de una consulta padre inexistente o posterior`); delete q.parent; }
    seen.add(q.id);
  }
  return { queries: out, errors };
};

/** Recorre todas las referencias {prop|url|parent} de una consulta (útil para validar y para el editor). */
export const collectRefs = (query) => {
  const refs = [];
  const visit = (g) => {
    for (const it of g.items) {
      if (it.type === 'group') visit(it);
      else for (const v of Array.isArray(it.value) ? it.value : [it.value]) { const k = v && REF_KEYS.find((x) => x in v); if (k) refs.push({ kind: k, name: v[k] }); }
    }
  };
  visit(query.filter);
  return refs;
};
