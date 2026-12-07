// Acceso a SQL Server (COMMERCE_POS) con tedious + generic-pool, igual que el resto del backend.
//
// Dos pools con identidades distintas (ver database/README.md → "Aislamiento entre comercios"):
//   tenantDb   login commerce_app (sin db_owner): toda consulta de un comercio. Al tomar la conexión se fija
//              sp_set_session_context('tenant_id') y la política RLS filtra por él; al devolverla se limpia.
//   platformDb login commerce_platform (rls_bypass): registro de comercios, resolución dominio→comercio, crons.
import { Connection, Request, TYPES } from "tedious";
import genericPool from "generic-pool";
import { commerceConfig } from "./config.js";

export { TYPES };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- parámetros tipados ---------------------------------------------------------------------------------
const typed = (type, value, options) => ({ __typed: true, type, value, options });
export const dec = (value, precision = 28, scale = 8) => typed(TYPES.Decimal, value, { precision, scale });
export const money = (value) => dec(value, 20, 4);
export const uuid = (value) => typed(TYPES.UniqueIdentifier, value);
export const json = (value) => typed(TYPES.NVarChar, value == null ? null : typeof value === "string" ? value : JSON.stringify(value), { length: "max" });
export const text = (value) => typed(TYPES.NVarChar, value ?? null, { length: "max" });
export const dto = (value) => typed(TYPES.DateTimeOffset, value ?? null, { scale: 3 });

const bind = (req, name, v) => {
  if (v && v.__typed) return req.addParameter(name, v.type, v.value, v.options);
  if (v === null || v === undefined) return req.addParameter(name, TYPES.NVarChar, null);
  if (typeof v === "boolean") return req.addParameter(name, TYPES.Bit, v);
  if (typeof v === "number") {
    return Number.isInteger(v) && Math.abs(v) < 2 ** 31
      ? req.addParameter(name, TYPES.Int, v)
      : req.addParameter(name, TYPES.Decimal, v, { precision: 28, scale: 8 });
  }
  if (typeof v === "bigint") return req.addParameter(name, TYPES.BigInt, v);
  if (v instanceof Date) return req.addParameter(name, TYPES.DateTimeOffset, v, { scale: 3 });
  if (typeof v === "string") {
    if (UUID_RE.test(v)) return req.addParameter(name, TYPES.UniqueIdentifier, v);
    return req.addParameter(name, TYPES.NVarChar, v, v.length > 4000 ? { length: "max" } : undefined);
  }
  return req.addParameter(name, TYPES.NVarChar, JSON.stringify(v), { length: "max" });
};

const normalize = (value) => (typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : value);

// ---- ejecución -------------------------------------------------------------------------------------------
const run = (conn, sql, params = {}) =>
  new Promise((resolve, reject) => {
    const rows = [];
    const request = new Request(sql, (error) => (error ? reject(error) : resolve(rows)));
    for (const [name, value] of Object.entries(params)) bind(request, name, value);
    request.on("row", (columns) => {
      const row = {};
      for (const col of columns) row[col.metadata.colName] = normalize(col.value);
      rows.push(row);
    });
    conn.execSql(request);
  });

const native = (conn, method) => new Promise((resolve, reject) => conn[method]((error) => (error ? reject(error) : resolve())));

/** Interfaz que reciben los handlers: query / one / proc / tx sobre una conexión ya dedicada. */
const api = (conn) => {
  const self = {
    /** SELECT/INSERT/UPDATE… -> filas. Parámetros: { nombre: valor } usados como @nombre. */
    query: (sql, params) => run(conn, sql, params),
    one: async (sql, params) => (await run(conn, sql, params))[0] ?? null,
    /**
     * Ejecuta un procedimiento con parámetros de salida.
     * proc('dbo.usp_route_order', { order: id }, { n_fo: 'int' }) -> { n_fo: 1 }
     */
    async proc(name, params = {}, outputs = {}) {
      const outKeys = Object.keys(outputs);
      const decl = outKeys.map((k) => `DECLARE @${k} ${outputs[k]};`).join(" ");
      const args = [
        ...Object.keys(params).map((k) => `@${k} = @${k}`),
        ...outKeys.map((k) => `@${k} = @${k} OUTPUT`),
      ].join(", ");
      const select = outKeys.length ? ` SELECT ${outKeys.map((k) => `@${k} AS ${k}`).join(", ")};` : "";
      const rows = await run(conn, `${decl} EXEC ${name} ${args};${select}`, params);
      return outKeys.length ? rows[0] ?? {} : {};
    },
    /**
     * Transacción: confirma si el callback termina, revierte si lanza. Usa la API nativa de tedious (un BEGIN TRAN
     * dentro de sp_executesql provoca el error 266). Anidada dentro de otra transacción simplemente participa de ella.
     */
    async tx(fn) {
      if (conn.__txDepth > 0) return fn(self);
      await native(conn, "beginTransaction");
      conn.__txDepth = 1;
      try {
        const result = await fn(self);
        await native(conn, "commitTransaction");
        return result;
      } catch (error) {
        await native(conn, "rollbackTransaction").catch(() => {});
        throw error;
      } finally {
        conn.__txDepth = 0;
      }
    },
  };
  return self;
};

// ---- pools -----------------------------------------------------------------------------------------------
const makePool = ({ user, password }) => {
  const cfg = commerceConfig().db;
  if (!user || !password) {
    throw new Error("Faltan las credenciales de la base de comercio (backend/commerce/.env). Ejecute: ./database/apply.ps1 -AppLogins");
  }
  return genericPool.createPool(
    {
      create: () =>
        new Promise((resolve, reject) => {
          const conn = new Connection({
            server: cfg.server,
            authentication: { type: "default", options: { userName: user, password } },
            options: {
              port: 1433,
              database: cfg.name,
              encrypt: false,
              trustServerCertificate: true,
              connectTimeout: 15000,
              requestTimeout: 30000,
              enableArithAbort: true,
              abortTransactionOnError: true, // SET XACT_ABORT ON en toda la sesión
              useUTC: true,
            },
          });
          conn.on("connect", (error) => (error ? reject(error) : resolve(conn)));
          conn.on("error", () => {
            conn.__broken = true;
          });
          conn.on("end", () => {
            conn.__broken = true;
          });
          conn.connect();
        }),
      destroy: async (conn) => conn.close(),
      validate: async (conn) => !conn.__broken && conn.state?.name === "LoggedIn",
    },
    { max: cfg.poolMax, min: 0, testOnBorrow: true, acquireTimeoutMillis: 15000, idleTimeoutMillis: 60000, evictionRunIntervalMillis: 30000 },
  );
};

let pools;
const getPools = () =>
  (pools ??= {
    app: makePool(commerceConfig().db.app),
    platform: makePool(commerceConfig().db.platform),
  });

/** Sesión de un comercio: RLS activa con su tenant_id. */
export const withTenant = async (tenantId, fn) => {
  if (!UUID_RE.test(String(tenantId))) throw new Error("withTenant: tenant_id inválido");
  const pool = getPools().app;
  const conn = await pool.acquire();
  try {
    await run(conn, "EXEC sp_set_session_context @k, @v", { k: "tenant_id", v: String(tenantId) });
    return await fn(api(conn));
  } finally {
    // Nunca devolver una conexión con el contexto de otro comercio.
    await run(conn, "EXEC sp_set_session_context @k, NULL", { k: "tenant_id" }).catch(() => {
      conn.__broken = true;
    });
    await pool.release(conn);
  }
};

/** Sesión de plataforma (sin aislamiento por comercio). Solo para código de servidor de confianza. */
export const withPlatform = async (fn) => {
  const pool = getPools().platform;
  const conn = await pool.acquire();
  try {
    return await fn(api(conn));
  } finally {
    await pool.release(conn);
  }
};

export const closePools = async () => {
  if (!pools) return;
  const current = pools;
  pools = undefined;
  for (const pool of Object.values(current)) {
    await pool.drain();
    await pool.clear();
  }
};

// ---- errores SQL -> HTTP ---------------------------------------------------------------------------------
export class HttpError extends Error {
  constructor(status, message, { code = null, details = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Traduce errores de SQL Server (incluidos los THROW 500xx de los procedimientos) a respuestas HTTP. */
export const mapSqlError = (error) => {
  if (error instanceof HttpError) return error;
  const n = error?.number;
  const message = String(error?.message ?? "Error interno");
  if (n === 50001) return new HttpError(404, message, { code: "NOT_FOUND" });
  if (n === 50002 || n === 50010) return new HttpError(409, message, { code: n === 50010 ? "BANK_TX_USED" : "INVALID_STATE" });
  if (n === 50003) return new HttpError(422, message, { code: "BUSINESS_RULE" });
  if (n === 2601 || n === 2627) return new HttpError(409, "Ya existe un registro con esos datos.", { code: "DUPLICATE" });
  if (n === 547) return new HttpError(422, "Los datos no cumplen las reglas de integridad.", { code: "CONSTRAINT" });
  if (n === 33504 || n === 33505) return new HttpError(403, "Operación fuera del comercio activo.", { code: "RLS" });
  return null;
};
