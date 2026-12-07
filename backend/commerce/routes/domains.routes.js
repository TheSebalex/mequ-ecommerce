// Dominios personalizados de la tienda (Cloudflare for SaaS). Reutiliza las reglas y el cliente del sistema de
// menús: backend/utils/customDomains.js (validar, interpretar a Cloudflare, estados) y utils/cloudflare.js.
//   - Todo comercio tiene un subdominio gratis <slug>.<COMMERCE_BASE_DOMAIN> (creado al registrarse).
//   - Un dominio propio exige un plan con `custom_domain`; el cliente crea un CNAME y la plataforma lo verifica.
import { Router } from "express";
import { sendCustomDomainEmail } from "../mail.js";
import { createCloudflareClient } from "../domains/cloudflare.js";
import { STATUS, applyCheck, cloudflareFields, interpretCloudflare, normalizeHostname, notificationFor, publicDomain, validateHostname } from "../domains/rules.js";
import { getCustomDomainsConfig } from "../domains/config.js";
import { requireAuth, requirePermission } from "../auth.js";
import { commerceConfig } from "../config.js";
import { requireFeature, requireOnboarded, requireSubscription } from "../guards.js";
import { HttpError, withPlatform } from "../db.js";
import { id, platformRoute, str } from "../lib.js";

export const domainsRouter = Router();
domainsRouter.use(requireAuth, requireOnboarded, requireSubscription);
const canManage = requirePermission("settings.write");

const cfConfig = () => getCustomDomainsConfig();
const client = () => {
  const c = cfConfig();
  return c.enabled ? createCloudflareClient({ token: c.token, zoneId: c.zoneId, originSni: c.originSni }) : null;
};

// ---- modelo (adaptador para utils/customDomainsSync.js: mismas operaciones que customDomain.model.js) -----
const COLUMN_MAP = { ssl_status: "cf_ssl_status" };
const SSL_SUMMARY = { active: "active", error: "failed", disabled: "failed", pending: "pending" };

export const tenantDomainModel = {
  async listDue(now, limit = 50) {
    return withPlatform((db) =>
      db.query(
        `SELECT TOP (@limit) d.*, t.email, t.trade_name AS restaurant_name, t.slug AS username FROM dbo.tenant_domains d JOIN dbo.tenants t ON t.id = d.tenant_id
          WHERE d.kind = N'custom' AND d.status <> N'disabled' AND (d.last_checked_at IS NULL
                OR (d.status = N'pending') OR (d.status = N'error' AND d.last_checked_at < DATEADD(hour, -1, @now)) OR (d.status = N'active' AND d.last_checked_at < DATEADD(day, -1, @now)))
          ORDER BY d.last_checked_at`,
        { limit, now },
      ),
    );
  },
  async update(rowId, patch) {
    const sets = [];
    const params = { id: rowId };
    for (const [k, v] of Object.entries(patch)) {
      const col = COLUMN_MAP[k] ?? k;
      if (!["status", "cf_id", "cf_ssl_status", "ownership_txt_name", "ownership_txt_value", "failed_checks", "last_error", "last_checked_at", "verified_at"].includes(col)) continue;
      sets.push(`${col} = @${col}`);
      params[col] = v;
    }
    if (patch.status) {
      sets.push("ssl_status = @ssl_summary");
      params.ssl_summary = SSL_SUMMARY[patch.status] ?? "pending";
    }
    if (sets.length) await withPlatform((db) => db.query(`UPDATE dbo.tenant_domains SET ${sets.join(", ")} WHERE id = @id`, params));
  },
  // Un solo aviso por cambio de estado (si el envío falla se libera y se reintenta en la próxima verificación).
  async claimNotification(rowId, kind) {
    const rows = await withPlatform((db) => db.query("DECLARE @done TABLE (id uniqueidentifier); UPDATE dbo.tenant_domains SET notified_status = @k OUTPUT inserted.id INTO @done WHERE id = @id AND (notified_status IS NULL OR notified_status <> @k); SELECT id FROM @done;", { id: rowId, k: kind }));
    return rows.length > 0;
  },
  async releaseNotification(rowId) {
    await withPlatform((db) => db.query("UPDATE dbo.tenant_domains SET notified_status = NULL WHERE id = @id", { id: rowId }));
  },
};

const dto = (row) => (row ? { id: row.id, kind: row.kind, isPrimary: Boolean(row.is_primary), ...publicDomain({ ...row, ownership_txt_name: row.ownership_txt_name, ownership_txt_value: row.ownership_txt_value }) } : null);

domainsRouter.get(
  "/",
  platformRoute(async (req, _res, db) => {
    const cfg = cfConfig();
    const rows = await db.query("SELECT * FROM dbo.tenant_domains WHERE tenant_id = @t ORDER BY is_primary DESC, kind, created_at", { t: req.auth.tenantId });
    return { enabled: cfg.enabled, devAutoVerify: commerceConfig().domainsDevAutoVerify, cnameTarget: cfg.cnameTarget, baseDomain: commerceConfig().baseDomain, items: rows.map(dto) };
  }),
);

/** Conecta un dominio propio: valida, lo registra en Cloudflare y lo deja `pending` hasta que el DNS apunte. */
domainsRouter.post(
  "/",
  canManage,
  requireFeature("custom_domain", "Tu plan no incluye dominio personalizado. Actualiza tu plan para conectar tu dominio."),
  platformRoute(async (req, res, db) => {
    const cfg = cfConfig();
    const v = validateHostname(str(req.body?.hostname, { name: "Dominio", required: true, max: 253 }), {
      platformDomain: cfg.platformDomain, cnameTarget: cfg.cnameTarget, blocklist: [...cfg.blocklist, commerceConfig().baseDomain.split(":")[0]],
    });
    if (v.error) throw new HttpError(400, v.error, { code: "VALIDATION" });
    const hostname = v.hostname;
    const taken = await db.one("SELECT tenant_id FROM dbo.tenant_domains WHERE hostname = @h", { h: hostname });
    if (taken) {
      if (taken.tenant_id !== req.auth.tenantId) throw new HttpError(409, "Ese dominio ya está conectado a otro comercio.", { code: "DUPLICATE" });
      throw new HttpError(409, "Ese dominio ya está conectado.", { code: "DUPLICATE" });
    }
    const dev = commerceConfig().domainsDevAutoVerify;
    if (!cfg.enabled && !dev) throw new HttpError(501, "Los dominios personalizados aún no están habilitados en este servidor.", { code: "NOT_ENABLED" });

    const rowId = (await db.one("SELECT NEWID() AS id")).id.toLowerCase();
    await db.query("INSERT INTO dbo.tenant_domains (id, tenant_id, hostname, kind, status, ssl_status) VALUES (@id, @t, @h, N'custom', N'pending', N'pending')", { id: rowId, t: req.auth.tenantId, h: hostname });
    if (dev && !cfg.enabled) {
      await tenantDomainModel.update(rowId, { status: STATUS.ACTIVE, verified_at: new Date(), last_checked_at: new Date(), last_error: null });
    } else {
      await syncOne(rowId, { force: false });
    }
    res.status(201);
    return dto(await db.one("SELECT * FROM dbo.tenant_domains WHERE id = @id", { id: rowId }));
  }),
);

/** Sincroniza UN dominio con Cloudflare (alta, «Verificar ahora» y cron comparten esta función). */
export const syncOne = async (rowId, { force = false } = {}) => {
  const row = await withPlatform((db) =>
    db.one("SELECT d.*, t.email, t.trade_name AS restaurant_name, t.slug AS username FROM dbo.tenant_domains d JOIN dbo.tenants t ON t.id = d.tenant_id WHERE d.id = @id", { id: rowId }),
  );
  if (!row || row.status === STATUS.DISABLED) return row;
  const cf = client();
  if (!cf) return row;
  let result;
  try {
    if (row.cf_id) {
      if (force) await cf.refreshHostname(row.cf_id).catch(() => {});
      result = await cf.getHostname(row.cf_id);
    } else result = await cf.createHostname(row.hostname);
  } catch (error) {
    if (error?.notFound && row.cf_id) result = await cf.createHostname(row.hostname);
    else if (error?.duplicate) throw new HttpError(409, "Ese dominio ya está registrado en la plataforma.", { code: "DUPLICATE" });
    else if (error?.rejected) throw new HttpError(400, "No pudimos registrar ese dominio. Revisa que esté bien escrito.", { code: "VALIDATION" });
    else {
      console.error(`[commerce] Dominio ${row.hostname}: Cloudflare no respondió:`, error?.message ?? error);
      return row; // una caída de Cloudflare nunca baja un dominio activo
    }
  }
  const now = new Date();
  const interpreted = interpretCloudflare(result);
  const patch = { ...applyCheck(row, interpreted, now), ...cloudflareFields(result), ...(interpreted.state === STATUS.ACTIVE ? { ownership_txt_name: null, ownership_txt_value: null } : {}) };
  await tenantDomainModel.update(row.id, patch);
  const next = { ...row, ...patch };
  const kind = notificationFor(row.status, next.status);
  if (kind && row.email && (await tenantDomainModel.claimNotification(row.id, kind))) {
    await sendCustomDomainEmail({ to: row.email, name: row.restaurant_name, hostname: row.hostname, kind, reason: next.last_error }).catch(() => tenantDomainModel.releaseNotification(row.id));
  }
  return next;
};

domainsRouter.post(
  "/:id/verify",
  canManage,
  platformRoute(async (req, _res, db) => {
    const row = await db.one("SELECT id FROM dbo.tenant_domains WHERE id = @id AND tenant_id = @t AND kind = N'custom'", { id: id(req.params.id), t: req.auth.tenantId });
    if (!row) throw new HttpError(404, "Dominio no encontrado", { code: "NOT_FOUND" });
    await syncOne(row.id, { force: true });
    return dto(await db.one("SELECT * FROM dbo.tenant_domains WHERE id = @id", { id: row.id }));
  }),
);

/** Dominio principal (el que usan los enlaces y los QR). Solo uno por comercio. */
domainsRouter.post(
  "/:id/primary",
  canManage,
  platformRoute(async (req, _res, db) => {
    const row = await db.one("SELECT id, status FROM dbo.tenant_domains WHERE id = @id AND tenant_id = @t", { id: id(req.params.id), t: req.auth.tenantId });
    if (!row) throw new HttpError(404, "Dominio no encontrado", { code: "NOT_FOUND" });
    if (row.status !== "active") throw new HttpError(409, "El dominio debe estar activo para ser el principal.", { code: "INVALID_STATE" });
    await db.tx((tx) => tx.query("UPDATE dbo.tenant_domains SET is_primary = 0 WHERE tenant_id = @t AND is_primary = 1; UPDATE dbo.tenant_domains SET is_primary = 1 WHERE id = @id", { t: req.auth.tenantId, id: row.id }));
    return { ok: true };
  }),
);

domainsRouter.delete(
  "/:id",
  canManage,
  platformRoute(async (req, _res, db) => {
    const row = await db.one("SELECT * FROM dbo.tenant_domains WHERE id = @id AND tenant_id = @t", { id: id(req.params.id), t: req.auth.tenantId });
    if (!row) throw new HttpError(404, "Dominio no encontrado", { code: "NOT_FOUND" });
    if (row.kind === "subdomain") throw new HttpError(422, "El subdominio gratuito de tu tienda no se puede quitar.", { code: "BUSINESS_RULE" });
    const cf = client();
    if (cf && row.cf_id) {
      try {
        await cf.deleteHostname(row.cf_id);
      } catch (error) {
        if (!error?.notFound) throw new HttpError(502, "No pudimos quitar el dominio en Cloudflare. Inténtalo de nuevo.", { code: "UPSTREAM" });
      }
    }
    await db.query("DELETE FROM dbo.tenant_domains WHERE id = @id", { id: row.id });
    invalidateDomainCache(row.hostname);
    return { ok: true };
  }),
);

// ---- resolución dominio → comercio (la usa la tienda pública) -----------------------------------------------
const cache = new Map();
export const invalidateDomainCache = (host) => cache.delete(normalizeHostname(host));

/** host → { tenantId, slug } con caché de 60 s. Solo dominios activos. `null` si no existe. */
export const resolveHost = async (rawHost) => {
  const host = normalizeHostname(String(rawHost ?? "").split(":")[0]) || String(rawHost ?? "").toLowerCase();
  if (!host) return null;
  const hit = cache.get(host);
  if (hit && hit.expires > Date.now()) return hit.value;
  const base = commerceConfig().baseDomain.split(":")[0];
  // Subdominio de la plataforma: el slug se obtiene aquí (en SQL, LEFT con longitud negativa falla aunque el OR no aplique).
  const slug = host.endsWith(`.${base}`) ? host.slice(0, -(base.length + 1)) : null;
  const row = await withPlatform((db) =>
    db.one(
      `SELECT TOP 1 t.id, t.slug, t.status FROM dbo.tenants t
        WHERE t.status <> N'cancelled'
          AND ((@slug IS NOT NULL AND t.slug = @slug)
            OR EXISTS (SELECT 1 FROM dbo.tenant_domains d WHERE d.tenant_id = t.id AND d.hostname = @h AND d.status = N'active'))`,
      { h: host, slug },
    ),
  );
  const value = row ? { tenantId: row.id, slug: row.slug } : null;
  if (cache.size > 2000) cache.clear();
  cache.set(host, { value, expires: Date.now() + 60_000 });
  return value;
};
