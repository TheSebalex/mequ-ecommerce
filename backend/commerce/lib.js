// Utilidades comunes de las rutas: validación de entradas, wrapper de handlers y respuesta de errores.
import { HttpError, mapSqlError, uuid, withPlatform, withTenant } from "./db.js";

// ---- validación ------------------------------------------------------------------------------------------
export const bad = (message, details) => new HttpError(400, message, { code: "VALIDATION", details });

export const str = (value, { name, min = 0, max = 255, required = false, pattern, patternMessage } = {}) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw bad(`${name}: es obligatorio`);
    return null;
  }
  const s = String(value).trim();
  if (required && s.length < Math.max(min, 1)) throw bad(`${name}: es obligatorio`);
  if (s.length < min) throw bad(`${name}: mínimo ${min} caracteres`);
  if (s.length > max) throw bad(`${name}: máximo ${max} caracteres`);
  if (pattern && !pattern.test(s)) throw bad(patternMessage ?? `${name}: formato inválido`);
  return s;
};

export const num = (value, { name, min = -Infinity, max = Infinity, required = false, int = false } = {}) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw bad(`${name}: es obligatorio`);
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n))) throw bad(`${name}: número inválido`);
  if (n < min || n > max) throw bad(`${name}: debe estar entre ${min} y ${max}`);
  return n;
};

export const oneOf = (value, options, { name, required = false, fallback = null } = {}) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw bad(`${name}: es obligatorio`);
    return fallback;
  }
  if (!options.includes(value)) throw bad(`${name}: valor no permitido`);
  return value;
};

export const bool = (value, fallback = false) => (value === undefined || value === null ? fallback : value === true || value === "true" || value === 1 || value === "1");

export const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v ?? ""));
export const id = (value, name = "id") => {
  if (!isUuid(value)) throw bad(`${name}: identificador inválido`);
  return String(value).toLowerCase();
};

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export const slugify = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

export const parseJson = (value, fallback = null) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

// ---- handlers --------------------------------------------------------------------------------------------
/** Ruta de un comercio: corre dentro de withTenant (RLS activa). El handler devuelve el JSON o responde él mismo. */
export const tenantRoute = (handler) => async (req, res, next) => {
  try {
    const result = await withTenant(req.auth.tenantId, (db) => handler(req, res, db));
    if (!res.headersSent && result !== undefined) res.json(result);
  } catch (error) {
    next(error);
  }
};

/** Ruta de plataforma (sin comercio activo o con acceso a todos). */
export const platformRoute = (handler) => async (req, res, next) => {
  try {
    const result = await withPlatform((db) => handler(req, res, db));
    if (!res.headersSent && result !== undefined) res.json(result);
  } catch (error) {
    next(error);
  }
};

/** Manejador final de errores del router de comercio. */
export const errorHandler = (error, _req, res, _next) => {
  const mapped = mapSqlError(error);
  if (mapped) {
    return res.status(mapped.status).json({ error: mapped.message, code: mapped.code, details: mapped.details });
  }
  if (error?.type === "entity.too.large") return res.status(413).json({ error: "El contenido es demasiado grande.", code: "TOO_LARGE" });
  if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "JSON inválido.", code: "VALIDATION" });
  console.error("[commerce]", error);
  return res.status(500).json({ error: "Error interno del servidor", code: "INTERNAL" });
};

export { uuid };
