// Registro, sesión y recuperación de clave. El registro crea TODO el comercio en una sola transacción
// (usuario, comercio, sede, métodos de pago, subdominio y suscripción de prueba) y devuelve la sesión: a partir de
// ahí el panel exige completar el recorrido obligatorio (routes/onboarding.routes.js).
import crypto from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { isReservedSlug } from "../static/reservedSlugs.js";
import { BUSINESS_TYPE_CODES } from "../static/businessTypes.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "../mail.js";
import { baseHost, commerceConfig, storeUrlFor } from "../config.js";
import { checkPassword, hashPassword, requireAuth, signToken } from "../auth.js";
import { HttpError, uuid, withPlatform } from "../db.js";
import { EMAIL_RE, SLUG_RE, bad, bool, oneOf, parseJson, platformRoute, slugify, str } from "../lib.js";
import { emptyOnboarding, summarize } from "../services/onboarding.js";
import { getSubscriptionState } from "../services/subscription.js";

export const authRouter = Router();

// Solo cuentan los intentos fallidos: varios usuarios de un mismo comercio entrando bien desde una IP nunca se bloquean.
const failLimiter = rateLimit({ windowMs: 60_000, max: 20, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados intentos. Espera un minuto.", code: "RATE_LIMIT" } });

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const EXTRA_BUSINESS_TYPES = ["retail", "abasto", "bodega", "farmacia", "ferreteria", "supermercado", "minimarket", "servicios", "salon", "consultoria", "arte", "hogar", "regalos"];
export const ALL_BUSINESS_TYPES = [...new Set([...BUSINESS_TYPE_CODES, ...EXTRA_BUSINESS_TYPES])];

// Métodos de pago que se crean con el comercio (se afinan en el paso "Formas de pago" del recorrido).
const DEFAULT_METHODS = [
  { name: "Efectivo USD", type: "cash", currency: "USD", igtf: true, ref: false, mode: "none", pos: true, online: false, sort: 1 },
  { name: "Efectivo Bs", type: "cash", currency: "VES", igtf: false, ref: false, mode: "none", pos: true, online: false, sort: 2 },
  { name: "Pago Móvil", type: "pago_movil", currency: "VES", igtf: false, ref: true, mode: "manual", pos: true, online: true, sort: 3 },
  { name: "Transferencia", type: "bank_transfer", currency: "VES", igtf: false, ref: true, mode: "manual", pos: true, online: true, sort: 4 },
  { name: "Zelle", type: "zelle", currency: "USD", igtf: true, ref: true, mode: "manual", pos: false, online: true, sort: 5 },
  { name: "Punto de venta (tarjeta)", type: "debit_card", currency: "VES", igtf: false, ref: true, mode: "none", pos: true, online: false, sort: 6 },
];

const slugStatus = async (db, slug) => {
  if (!SLUG_RE.test(slug)) return { ok: false, reason: "invalid", message: "Usa de 3 a 40 letras minúsculas, números o guiones." };
  if (isReservedSlug(slug)) return { ok: false, reason: "reserved", message: "Ese enlace está reservado. Prueba con otro nombre." };
  const taken = await db.one("SELECT 1 AS x FROM dbo.tenants WHERE slug = @slug UNION ALL SELECT 1 FROM dbo.tenant_domains WHERE hostname = @host", {
    slug,
    host: `${slug}.${baseHost()}`,
  });
  return taken ? { ok: false, reason: "taken", message: "Ese enlace ya está en uso. Prueba con otro nombre o agrégale un número." } : { ok: true };
};

/** Disponibilidad en vivo del enlace de la tienda (la pantalla de registro la consulta mientras se escribe). */
authRouter.get(
  "/slug-available",
  platformRoute(async (req, _res, db) => {
    const slug = slugify(req.query.slug);
    return { slug, ...(await slugStatus(db, slug)), url: `${slug}.${commerceConfig().baseDomain}` };
  }),
);

authRouter.post(
  "/register",
  failLimiter,
  platformRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const email = str(b.email, { name: "Correo", required: true, max: 254 })?.toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad("Correo: formato inválido");
    const password = str(b.password, { name: "Contraseña", required: true, min: 8, max: 100 });
    const fullName = str(b.fullName, { name: "Tu nombre", required: true, min: 2, max: 120 });
    const businessName = str(b.businessName, { name: "Nombre del negocio", required: true, min: 2, max: 80 });
    const slug = slugify(b.slug || businessName);
    const phone = str(b.phone, { name: "Teléfono", max: 30 });
    const businessType = oneOf(b.businessType, ALL_BUSINESS_TYPES, { name: "Tipo de negocio", fallback: "other" });
    const planCode = oneOf(b.planCode, ["tienda", "tienda_pos", "multisede"], { name: "Plan", fallback: "tienda_pos" });
    if (!bool(b.acceptTerms)) throw bad("Debes aceptar los términos y condiciones.");

    const cfg = commerceConfig();
    const result = await db.tx(async (tx) => {
      const status = await slugStatus(tx, slug);
      if (!status.ok) throw new HttpError(409, status.message, { code: `SLUG_${status.reason.toUpperCase()}` });
      if (await tx.one("SELECT 1 AS x FROM dbo.users WHERE email = @email", { email })) {
        throw new HttpError(409, "Ya existe una cuenta con ese correo. Inicia sesión.", { code: "EMAIL_TAKEN" });
      }
      const price = await tx.one(
        `SELECT TOP 1 pp.id FROM dbo.plan_prices pp JOIN dbo.plans p ON p.id = pp.plan_id
          WHERE p.code = @code AND p.is_active = 1 AND pp.is_active = 1 ORDER BY pp.interval_months`,
        { code: planCode },
      );
      if (!price) throw bad("Plan no disponible");
      const ownerRole = await tx.one("SELECT id FROM dbo.roles WHERE tenant_id IS NULL AND code = N'owner'");

      const userId = crypto.randomUUID();
      const tenantId = crypto.randomUUID();
      const locationId = crypto.randomUUID();
      const trialEnds = new Date(Date.now() + cfg.trialDays * 24 * 3600 * 1000);

      await tx.query(
        `INSERT INTO dbo.users (id, email, full_name, phone, password_hash) VALUES (@uid, @email, @name, @phone, @hash);
         INSERT INTO dbo.tenants (id, slug, trade_name, legal_name, business_type, phone, email, status, onboarding)
         VALUES (@tid, @slug, @biz, @biz, @type, @phone, @email, N'trial', @onb);`,
        { uid: userId, tid: tenantId, email, name: fullName, phone, hash: await hashPassword(password), slug, biz: businessName, type: businessType, onb: JSON.stringify(emptyOnboarding()) },
      );
      await tx.proc("dbo.usp_bootstrap_tenant", { tenant: tenantId });
      await tx.query(
        `INSERT INTO dbo.tenant_members (tenant_id, user_id, role_id, is_owner) VALUES (@tid, @uid, @role, 1);
         INSERT INTO dbo.locations (id, tenant_id, code, name, kind) VALUES (@lid, @tid, N'PRINCIPAL', N'Sede principal', N'store');
         UPDATE dbo.tenant_settings SET default_location_id = @lid WHERE tenant_id = @tid;
         INSERT INTO dbo.tenant_domains (tenant_id, hostname, kind, is_primary, verified_at, ssl_status, status)
         VALUES (@tid, @host, N'subdomain', 1, SYSDATETIMEOFFSET(), N'active', N'active');
         INSERT INTO dbo.subscriptions (tenant_id, plan_price_id, status, trial_ends_at, current_period_start, current_period_end)
         VALUES (@tid, @price, N'trialing', @trialEnds, SYSDATETIMEOFFSET(), @trialEnds);`,
        { tid: tenantId, uid: userId, role: ownerRole.id, lid: locationId, host: `${slug}.${baseHost()}`, price: price.id, trialEnds },
      );
      for (const m of DEFAULT_METHODS) {
        await tx.query(
          `INSERT INTO dbo.payment_methods (tenant_id, name, method_type, currency, igtf_applies, requires_reference, verification_mode,
                                            available_pos, available_online, sort_index, is_active)
           VALUES (@tid, @name, @type, @cur, @igtf, @ref, @mode, @pos, @online, @sort, 1)`,
          { tid: tenantId, name: m.name, type: m.type, cur: m.currency, igtf: m.igtf, ref: m.ref, mode: m.mode, pos: m.pos, online: m.online, sort: m.sort },
        );
      }
      const token = crypto.randomBytes(32).toString("hex");
      await tx.query(
        `INSERT INTO dbo.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (@uid, N'email_verification', @h, DATEADD(hour, 48, SYSDATETIMEOFFSET()))`,
        { uid: userId, h: sha256(token) },
      );
      return { userId, tenantId, verifyToken: token };
    });

    // El correo no debe romper el registro (SMTP puede no estar configurado en desarrollo).
    sendVerificationEmail({ to: email, verifyUrl: `${cfg.adminUrl}/verificar-correo?token=${result.verifyToken}` }).catch((e) =>
      console.warn("[commerce] No se pudo enviar el correo de verificación:", e?.message ?? e),
    );

    const session = signToken({ uid: result.userId, tid: result.tenantId });
    return {
      token: session,
      user: { id: result.userId, email, fullName },
      tenant: { id: result.tenantId, slug, name: businessName, storeUrl: storeUrlFor(`${slug}.${baseHost()}`) },
      onboarding: summarize(emptyOnboarding()),
    };
  }),
);

authRouter.post(
  "/login",
  failLimiter,
  platformRoute(async (req, _res, db) => {
    const identifier = str(req.body?.identifier ?? req.body?.email, { name: "Correo o usuario", required: true, max: 254 }).toLowerCase();
    const password = str(req.body?.password, { name: "Contraseña", required: true, max: 100 });
    const user = await db.one("SELECT id, email, username, full_name, password_hash, is_active, is_platform_admin FROM dbo.users WHERE email = @i OR username = @i", { i: identifier });
    const ok = user && user.is_active && (await checkPassword(password, user.password_hash));
    if (!ok) throw new HttpError(401, "Correo o contraseña incorrectos.", { code: "BAD_CREDENTIALS" });

    const memberships = await db.query(
      `SELECT t.id, t.slug, t.trade_name AS name, t.status, m.is_owner, COALESCE(r.code, N'staff') AS role
         FROM dbo.tenant_members m JOIN dbo.tenants t ON t.id = m.tenant_id LEFT JOIN dbo.roles r ON r.id = m.role_id
        WHERE m.user_id = @uid AND m.is_active = 1 AND t.status <> N'cancelled' ORDER BY m.is_owner DESC, t.created_at`,
      { uid: user.id },
    );
    if (!memberships.length) throw new HttpError(403, "Tu usuario no pertenece a ningún comercio activo.", { code: "NO_TENANT" });
    const wanted = req.body?.tenantId ? memberships.find((m) => m.id === String(req.body.tenantId).toLowerCase()) : null;
    const tenant = wanted ?? memberships[0];
    await db.query("UPDATE dbo.users SET last_login_at = SYSDATETIMEOFFSET() WHERE id = @id", { id: user.id });
    return {
      token: signToken({ uid: user.id, tid: tenant.id }),
      user: { id: user.id, email: user.email, fullName: user.full_name, platformAdmin: Boolean(user.is_platform_admin) },
      tenant,
      tenants: memberships,
    };
  }),
);

authRouter.post(
  "/switch-tenant",
  requireAuth,
  platformRoute(async (req, _res, db) => {
    const tid = String(req.body?.tenantId ?? "").toLowerCase();
    const m = await db.one("SELECT 1 AS x FROM dbo.tenant_members WHERE user_id = @u AND tenant_id = @t AND is_active = 1", { u: req.auth.userId, t: tid });
    if (!m) throw new HttpError(403, "No perteneces a ese comercio.", { code: "FORBIDDEN" });
    return { token: signToken({ uid: req.auth.userId, tid }) };
  }),
);

/** Todo lo que el panel y las apps necesitan al abrir: usuario, comercio, permisos, recorrido y suscripción. */
authRouter.get(
  "/me",
  requireAuth,
  platformRoute(async (req, _res, db) => {
    const { userId, tenantId } = req.auth;
    const user = await db.one("SELECT id, email, username, full_name, phone, email_verified_at, is_platform_admin FROM dbo.users WHERE id = @id", { id: userId });
    const tenant = await db.one(
      `SELECT t.id, t.slug, t.trade_name, t.legal_name, t.business_type, t.rif, t.fiscal_address, t.phone, t.email, t.status, t.onboarding,
              s.pricing_currency, s.rate_source, s.is_special_taxpayer, s.igtf_rate, s.prices_include_tax, s.show_ves_prices, s.default_location_id
         FROM dbo.tenants t LEFT JOIN dbo.tenant_settings s ON s.tenant_id = t.id WHERE t.id = @id`,
      { id: tenantId },
    );
    const subscription = await getSubscriptionState(db, tenantId);
    const domain = await db.one("SELECT TOP 1 hostname FROM dbo.tenant_domains WHERE tenant_id = @t AND status = N'active' ORDER BY is_primary DESC, kind DESC", { t: tenantId });
    const cfg = commerceConfig();
    return {
      user: { id: user.id, email: user.email, username: user.username, fullName: user.full_name, phone: user.phone, emailVerified: Boolean(user.email_verified_at), platformAdmin: Boolean(user.is_platform_admin) },
      tenant: {
        id: tenant.id, slug: tenant.slug, name: tenant.trade_name, legalName: tenant.legal_name, businessType: tenant.business_type, rif: tenant.rif,
        fiscalAddress: tenant.fiscal_address, phone: tenant.phone, email: tenant.email, status: tenant.status,
        pricingCurrency: tenant.pricing_currency, rateSource: tenant.rate_source, isSpecialTaxpayer: Boolean(tenant.is_special_taxpayer),
        igtfRate: Number(tenant.igtf_rate), pricesIncludeTax: Boolean(tenant.prices_include_tax), showVesPrices: Boolean(tenant.show_ves_prices),
        defaultLocationId: tenant.default_location_id,
        storeUrl: domain ? storeUrlFor(domain.hostname) : null,
        baseDomain: cfg.baseDomain,
      },
      role: req.auth.role,
      isOwner: req.auth.isOwner,
      permissions: req.auth.permissions,
      onboarding: summarize(tenant.onboarding),
      subscription,
    };
  }),
);

authRouter.post(
  "/verify-email",
  platformRoute(async (req, _res, db) => {
    const token = str(req.body?.token, { name: "Token", required: true, max: 200 });
    const row = await db.one(
      "SELECT id, user_id FROM dbo.auth_tokens WHERE token_hash = @h AND purpose = N'email_verification' AND used_at IS NULL AND expires_at > SYSDATETIMEOFFSET()",
      { h: sha256(token) },
    );
    if (!row) throw new HttpError(400, "El enlace venció o ya se usó. Solicita uno nuevo desde el panel.", { code: "TOKEN_INVALID" });
    await db.query("UPDATE dbo.auth_tokens SET used_at = SYSDATETIMEOFFSET() WHERE id = @id; UPDATE dbo.users SET email_verified_at = SYSDATETIMEOFFSET() WHERE id = @u", { id: row.id, u: row.user_id });
    return { ok: true };
  }),
);

authRouter.post(
  "/resend-verification",
  requireAuth,
  platformRoute(async (req, _res, db) => {
    const user = await db.one("SELECT email, email_verified_at FROM dbo.users WHERE id = @id", { id: req.auth.userId });
    if (user.email_verified_at) return { ok: true, alreadyVerified: true };
    const token = crypto.randomBytes(32).toString("hex");
    await db.query(
      "INSERT INTO dbo.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (@u, N'email_verification', @h, DATEADD(hour, 48, SYSDATETIMEOFFSET()))",
      { u: req.auth.userId, h: sha256(token) },
    );
    await sendVerificationEmail({ to: user.email, verifyUrl: `${commerceConfig().adminUrl}/verificar-correo?token=${token}` }).catch(() => {});
    return { ok: true };
  }),
);

// Siempre responde igual exista o no la cuenta (no revela qué correos están registrados).
authRouter.post(
  "/forgot-password",
  failLimiter,
  platformRoute(async (req, _res, db) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    if (EMAIL_RE.test(email)) {
      const user = await db.one("SELECT id FROM dbo.users WHERE email = @e AND is_active = 1", { e: email });
      if (user) {
        const token = crypto.randomBytes(32).toString("hex");
        await db.query(
          "INSERT INTO dbo.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (@u, N'password_reset', @h, DATEADD(hour, 2, SYSDATETIMEOFFSET()))",
          { u: user.id, h: sha256(token) },
        );
        sendPasswordResetEmail({ to: email, resetUrl: `${commerceConfig().adminUrl}/restablecer?token=${token}` }).catch(() => {});
      }
    }
    return { ok: true, message: "Si el correo existe, te enviamos un enlace para restablecer la contraseña." };
  }),
);

authRouter.post(
  "/reset-password",
  failLimiter,
  platformRoute(async (req, _res, db) => {
    const token = str(req.body?.token, { name: "Token", required: true, max: 200 });
    const password = str(req.body?.password, { name: "Contraseña", required: true, min: 8, max: 100 });
    const row = await db.one(
      "SELECT id, user_id FROM dbo.auth_tokens WHERE token_hash = @h AND purpose = N'password_reset' AND used_at IS NULL AND expires_at > SYSDATETIMEOFFSET()",
      { h: sha256(token) },
    );
    if (!row) throw new HttpError(400, "El enlace venció o ya se usó.", { code: "TOKEN_INVALID" });
    await db.query("UPDATE dbo.users SET password_hash = @p WHERE id = @u; UPDATE dbo.auth_tokens SET used_at = SYSDATETIMEOFFSET() WHERE id = @id", {
      p: await hashPassword(password), u: row.user_id, id: row.id,
    });
    return { ok: true };
  }),
);

export { parseJson, uuid };
