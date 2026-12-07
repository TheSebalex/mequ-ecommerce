// Bloques del page builder definidos por el comerciante (tabla custom_blocks). La definición se vuelve a sanear
// SIEMPRE al leerla: lo guardado nunca se confía.
import crypto from "node:crypto";
import { BLOCK_KEY_RE, canOverride, sanitizeBlockDef } from "@ecom/storefront-blocks/blockdef";
import { HttpError } from "../db.js";
import { parseJson } from "../lib.js";
import { runBlockQueries } from "./blockQueries.js";

const row = (r) => {
  const { def } = sanitizeBlockDef(parseJson(r.definition, {}), { kind: r.kind });
  return { key: r.block_key, kind: r.kind, label: r.label, description: r.description, category: r.category, isActive: Boolean(r.is_active), def, updatedAt: r.updated_at };
};

export const listBlocks = async (db) => (await db.query("SELECT * FROM dbo.custom_blocks ORDER BY kind, label")).map(row);

/** { [key]: { kind, def } } de los bloques activos: lo que necesitan sanitizeTree y el renderizador. */
export const activeBlockMap = async (db) => {
  const map = {};
  for (const b of (await listBlocks(db)).filter((x) => x.isActive)) map[b.key] = { kind: b.kind, def: b.def };
  return map;
};

/** Contexto para sanitizeTree (solo los bloques propios; los overrides no cambian el esquema del árbol). */
export const treeContext = (map) => ({ blocks: Object.fromEntries(Object.entries(map).filter(([, b]) => b.kind === "custom").map(([k, b]) => [k, b.def])) });

export const saveBlock = async (db, tenantId, userId, key, body) => {
  const kind = body?.kind === "override" ? "override" : "custom";
  if (kind === "custom" && !BLOCK_KEY_RE.test(key)) throw new HttpError(400, "La clave debe usar minúsculas, números y guiones (2-40 caracteres).", { code: "VALIDATION" });
  if (kind === "override" && !canOverride(key)) throw new HttpError(400, "Ese bloque no se puede personalizar.", { code: "VALIDATION" });
  const { def, errors, valid } = sanitizeBlockDef(body?.definition, { kind });
  if (!valid) throw new HttpError(400, `Plantilla inválida: ${errors[0]}`, { code: "VALIDATION" });
  const label = String(body?.label ?? "").trim().slice(0, 120);
  if (!label) throw new HttpError(400, "Falta el nombre del bloque.", { code: "VALIDATION" });
  const params = {
    t: tenantId, k: key, kind, label, d: body?.description ? String(body.description).slice(0, 300) : null, c: body?.category ? String(body.category).slice(0, 40) : null,
    def: JSON.stringify(def), a: body?.isActive === false ? 0 : 1, u: userId,
  };
  const existing = await db.one("SELECT id FROM dbo.custom_blocks WHERE block_key = @k", { k: key });
  if (existing) {
    await db.query("UPDATE dbo.custom_blocks SET kind = @kind, label = @label, description = @d, category = @c, definition = @def, is_active = @a WHERE id = @id", { ...params, id: existing.id });
  } else {
    await db.query(
      "INSERT INTO dbo.custom_blocks (id, tenant_id, block_key, kind, label, description, category, definition, is_active, created_by) VALUES (@id, @t, @k, @kind, @label, @d, @c, @def, @a, @u)",
      { ...params, id: crypto.randomUUID() },
    );
  }
  return { key, warnings: errors };
};

export const deleteBlock = async (db, key) => db.query("DELETE FROM dbo.custom_blocks WHERE block_key = @k", { k: key });

/** Consultas de todos los bloques de un árbol: { [nodeId]: { [queryId]: filas } }. */
export const resolveTreeBlockData = async (db, tree, map, { props = {}, url = {}, mediaUrl }) => {
  const out = {};
  const budget = { left: 40 };
  for (const [id, n] of Object.entries(tree ?? {})) {
    const name = n?.type?.resolvedName;
    const own = (k) => (typeof k === "string" && Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null);
    const entry = name === "Custom" ? own(n.props?.block) : own(name)?.kind === "override" ? own(name) : null;
    if (!entry?.def?.queries?.length) continue;
    const nodeProps = name === "Custom" ? n.props.values : n.props;
    out[id] = await runBlockQueries(db, entry.def.queries, { props: { ...props, ...nodeProps }, url, mediaUrl }, budget);
  }
  return out;
};
