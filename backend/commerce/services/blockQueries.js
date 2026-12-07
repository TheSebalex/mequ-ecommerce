// Ejecuta las consultas de los bloques personalizados (descritas como datos en @ecom/storefront-blocks/query).
//
// Seguridad:
//  - El comerciante nunca aporta SQL ni nombres de columna: cada campo de cada modelo se asocia aquí, a mano, a una
//    columna fija (COLUMNS). Los campos llegan ya validados por sanitizeQuery; aun así se vuelven a comprobar.
//  - Todos los valores viajan como parámetros; `LIKE` escapa %, _, [ y \; `IN` usa OPENJSON.
//  - Corre bajo `withTenant` (RLS): una consulta jamás ve filas de otro comercio.
//  - Los modelos son de solo lectura y solo exponen lo que ya ve un visitante de la tienda.
//  - Topes: filas por consulta, consultas por página y filas padre con consultas hijas.
import { COMPARATORS, MODELS, fieldType, isFilterable, isSortable } from "@ecom/storefront-blocks/datamodels";

export const MAX_RUNS_PER_PAGE = 40;
const MAX_PARENT_ROWS = 20;

const BASE = {
  products: `SELECT c.name AS [name], c.slug AS [slug], c.sku AS [sku], p.description AS [description], p.short_description AS [shortDescription],
                    c.price AS [price], c.price_ves AS [priceVes], v.compare_at_price AS [compareAtPrice],
                    CAST(CASE WHEN v.compare_at_price IS NOT NULL AND v.compare_at_price > c.price THEN 1 ELSE 0 END AS bit) AS [onSale],
                    c.available AS [available], p.primary_category_id AS [categoryId], cat.slug AS [categorySlug], cat.name AS [categoryName],
                    p.created_at AS [createdAt], c.pricing_currency AS [currency],
                    (SELECT TOP 1 m.storage_key FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = p.id ORDER BY pm.sort_index) AS [imageKey]
               FROM dbo.v_channel_catalog c JOIN dbo.products p ON p.id = c.product_id JOIN dbo.product_variants v ON v.id = c.variant_id
               LEFT JOIN dbo.categories cat ON cat.id = p.primary_category_id WHERE c.channel = N'online_store'`,
  categories: `SELECT c.id AS [id], c.name AS [name], c.slug AS [slug], c.icon AS [icon], c.is_featured AS [featured], c.sort_order AS [sortOrder], c.parent_id AS [parentId],
                      (SELECT COUNT(*) FROM dbo.products p WHERE p.primary_category_id = c.id AND p.status = N'active' AND p.deleted_at IS NULL) AS [productCount]
                 FROM dbo.categories c WHERE c.is_visible = 1`,
  locations: `SELECT l.name AS [name], l.address AS [address], l.city AS [city], l.state AS [state], l.phone AS [phone], l.pickup_ready_minutes AS [readyMinutes]
                FROM dbo.locations l WHERE l.is_active = 1 AND l.is_pickup_point = 1`,
  paymentMethods: `SELECT m.name AS [name], m.method_type AS [type], m.currency AS [currency], m.sort_index AS [sortIndex]
                     FROM dbo.payment_methods m WHERE m.is_active = 1 AND m.available_online = 1`,
  promotions: `SELECT pr.name AS [name], pr.discount_type AS [discountType], pr.value AS [value], pr.starts_at AS [startsAt], pr.ends_at AS [endsAt]
                 FROM dbo.promotions pr WHERE pr.is_active = 1 AND pr.coupon_code IS NULL AND (pr.starts_at IS NULL OR pr.starts_at <= SYSDATETIMEOFFSET()) AND (pr.ends_at IS NULL OR pr.ends_at >= SYSDATETIMEOFFSET())`,
  pages: `SELECT pg.title AS [title], pg.route_path AS [routePath], pg.page_type AS [pageType] FROM dbo.pages pg WHERE pg.status = N'published' AND pg.noindex = 0`,
};

const like = (v) => String(v).replace(/[!%_[]/g, (c) => `!${c}`); // el escape de LIKE es «!»

const coerce = (value, type) => {
  if (value === null || value === undefined) return undefined;
  if (type === "number") { const n = Number(value); return Number.isFinite(n) ? n : undefined; }
  if (type === "boolean") return value === true || value === "true" || value === "1" || value === 1 ? true : value === false || value === "false" || value === "0" || value === 0 ? false : undefined;
  if (type === "date") { const d = new Date(String(value)); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); }
  return String(value).slice(0, 200);
};

/** Resuelve un valor del filtro (literal o referencia). `undefined` = no se puede resolver => la condición se omite. */
const resolve = (v, type, ctx) => {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const raw = "prop" in v ? ctx.props?.[v.prop] : "url" in v ? ctx.url?.[v.url] : "parent" in v ? ctx.parentRow?.[v.parent] : undefined;
    if (Array.isArray(raw)) return undefined;
    return coerce(raw, type);
  }
  return coerce(v, type);
};

/** Compila el árbol de filtros a SQL parametrizado. Devuelve null si no queda ninguna condición utilizable. */
const compileGroup = (group, model, ctx, params) => {
  const parts = [];
  for (const item of group.items ?? []) {
    let sql = null;
    if (item.type === "group") sql = compileGroup(item, model, ctx, params);
    else if (item.type === "cond") sql = compileCond(item, model, ctx, params);
    if (sql) parts.push(sql);
  }
  if (!parts.length) return null;
  const joined = `(${parts.join(group.op === "or" ? " OR " : " AND ")})`;
  return group.not ? `(NOT ${joined})` : joined;
};

const compileCond = (c, model, ctx, params) => {
  const type = fieldType(model, c.field);
  if (!type || !isFilterable(model, c.field) || !COMPARATORS[type].includes(c.cmp)) return null;
  const col = `x.[${c.field}]`;
  const bind = (value) => {
    const name = `q${Object.keys(params).length}`;
    params[name] = value;
    return `@${name}`;
  };
  switch (c.cmp) {
    case "isNull": return `${col} IS NULL`;
    case "notNull": return `${col} IS NOT NULL`;
    case "in": {
      const list = (Array.isArray(c.value) ? c.value : []).map((v) => resolve(v, type, ctx)).filter((v) => v !== undefined);
      return list.length ? `${col} IN (SELECT [value] FROM OPENJSON(${bind(JSON.stringify(list.map(String)))}))` : null;
    }
    case "between": {
      const [a, b] = (Array.isArray(c.value) ? c.value : []).map((v) => resolve(v, type, ctx));
      return a === undefined || b === undefined ? null : `${col} BETWEEN ${bind(a)} AND ${bind(b)}`;
    }
    case "contains": case "startsWith": {
      const v = resolve(c.value, type, ctx);
      if (v === undefined || v === "") return null;
      const pattern = c.cmp === "contains" ? `N'%' + ${bind(like(v))} + N'%'` : `${bind(like(v))} + N'%'`;
      return `${col} LIKE ${pattern} ESCAPE N'!'`;
    }
    default: {
      const v = resolve(c.value, type, ctx);
      if (v === undefined) return null;
      const op = { eq: "=", ne: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[c.cmp];
      return type === "date" ? `${col} ${op} TRY_CONVERT(datetimeoffset, ${bind(v)})` : `${col} ${op} ${bind(v)}`;
    }
  }
};

const ORDER_COLS = (model, sort) => {
  const parts = (sort ?? []).filter((s) => isSortable(model, s.field)).map((s) => `x.[${s.field}] ${s.dir === "desc" ? "DESC" : "ASC"}`);
  return parts.length ? parts.join(", ") : "(SELECT NULL)";
};

/** Convierte una fila SQL al DTO público del modelo (solo campos declarados). */
const toDto = (model, row, mediaUrl) => {
  const out = {};
  for (const [key, def] of Object.entries(MODELS[model].fields)) {
    let v = row[key];
    if (v instanceof Date) v = v.toISOString();
    else if (def.type === "number" && v != null) v = Number(v);
    else if (def.type === "boolean" && v != null) v = Boolean(v);
    if (v !== undefined) out[key] = v;
  }
  if (model === "products") {
    out.imageUrl = row.imageKey ? mediaUrl(row.imageKey) : "";
    out.url = `/producto/${row.slug}`;
    out.currency = row.currency;
  }
  if (model === "categories") out.url = `/productos?categoria=${row.slug}`;
  return out;
};

/** Ejecuta UNA consulta. */
export const runQuery = async (db, query, ctx) => {
  const model = query.model;
  if (!BASE[model] || !MODELS[model]) return [];
  const params = { limit: Math.min(Math.max(Number(query.limit) || 12, 1), 60) };
  const where = compileGroup(query.filter ?? { items: [] }, model, ctx, params);
  const sql = `SELECT TOP (@limit) x.* FROM (${BASE[model]}) x ${where ? `WHERE ${where}` : ""} ORDER BY ${ORDER_COLS(model, query.sort)}`;
  const rows = await db.query(sql, params);
  return rows.map((r) => toDto(model, r, ctx.mediaUrl));
};

/**
 * Resuelve las consultas de un bloque: { [id]: filas }. Las consultas con `parent` no aparecen en el nivel superior:
 * se ejecutan una vez por fila padre y cuelgan de ella bajo su propio id (`{{#each ofertas}}{{#each resenas}}`).
 */
export const runBlockQueries = async (db, queries, ctx, budget) => {
  const results = {};
  for (const q of queries ?? []) {
    if (budget.left <= 0) { results[q.id] = []; continue; }
    if (!q.parent) {
      budget.left -= 1;
      results[q.id] = await runQuery(db, q, { ...ctx, parentRow: null });
    } else {
      const parentRows = results[q.parent.query] ?? [];
      for (const row of parentRows.slice(0, MAX_PARENT_ROWS)) {
        if (budget.left <= 0) { row[q.id] = []; continue; }
        budget.left -= 1;
        row[q.id] = await runQuery(db, q, { ...ctx, parentRow: row });
      }
    }
  }
  // lo que sea hijo no se publica como resultado de primer nivel
  for (const q of queries ?? []) if (q.parent) delete results[q.id];
  return results;
};

export const newBudget = () => ({ left: MAX_RUNS_PER_PAGE });
