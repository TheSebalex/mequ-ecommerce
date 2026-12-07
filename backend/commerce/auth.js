// Sesiones del módulo de comercio. JWT propio (secreto y audiencia propios:
// otro sistema no puede reutilizar estas sesiones). Lleva el comercio activo y el rol del miembro.
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { commerceConfig } from "./config.js";
import { HttpError, uuid, withPlatform } from "./db.js";
import { isOnboarded } from "./services/onboarding.js";

const AUDIENCE = "commerce-pos";
const DEV_SECRET = "commerce-dev-secret-no-usar-en-produccion";

const secret = () => {
  const s = commerceConfig().jwtSecret;
  if (s) return s;
  if (commerceConfig().isProduction) throw new Error("COMMERCE_JWT_SECRET es obligatorio en producción.");
  return DEV_SECRET;
};

/** Claims: { uid, tid, mid, role, perms?, pa? } — pa = administrador de la plataforma. */
export const signToken = (claims, { expiresIn = "30d" } = {}) =>
  jwt.sign(claims, secret(), { algorithm: "HS256", audience: AUDIENCE, expiresIn });

export const verifyToken = (token) => jwt.verify(token, secret(), { algorithms: ["HS256"], audience: AUDIENCE });

export const hashPassword = (plain) => bcrypt.hash(plain, 10);
export const checkPassword = (plain, hash) => (hash ? bcrypt.compare(plain, hash) : Promise.resolve(false));

/** ¿El patrón de permiso concede `needed`? "*" todo · "catalog.*" todo el módulo · "pos.sell" exacto. */
export const grants = (permissions, needed) =>
  (permissions ?? []).some((p) => p === "*" || p === needed || (p.endsWith(".*") && needed.startsWith(p.slice(0, -1))));

/** Middleware: exige sesión válida y deja req.auth = { userId, tenantId, memberId, role, permissions, platformAdmin }. */
export const requireAuth = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : req.cookies?.commerce_token;
    if (!token) throw new HttpError(401, "Inicia sesión para continuar.", { code: "UNAUTHENTICATED" });
    let claims;
    try {
      claims = verifyToken(token);
    } catch {
      throw new HttpError(401, "Tu sesión venció. Inicia sesión de nuevo.", { code: "UNAUTHENTICATED" });
    }
    // Los permisos se leen en cada petición: revocar un miembro o cambiar su rol surte efecto de inmediato.
    const member = await withPlatform((db) =>
      db.one(
        `SELECT m.id AS member_id, m.is_active AS member_active, m.is_owner, u.is_active AS user_active, u.is_platform_admin,
                COALESCE(r.code, N'staff') AS role, COALESCE(r.permissions, N'[]') AS permissions, m.extra_permissions,
                t.status AS tenant_status, t.onboarding
           FROM dbo.tenant_members m
           JOIN dbo.users u ON u.id = m.user_id
           JOIN dbo.tenants t ON t.id = m.tenant_id
           LEFT JOIN dbo.roles r ON r.id = m.role_id
          WHERE m.tenant_id = @tid AND m.user_id = @uid`,
        { tid: uuid(claims.tid), uid: uuid(claims.uid) },
      ),
    );
    if (!member || !member.member_active || !member.user_active) {
      throw new HttpError(401, "Tu acceso a este comercio fue desactivado.", { code: "UNAUTHENTICATED" });
    }
    if (member.tenant_status === "cancelled") throw new HttpError(403, "Este comercio fue dado de baja.", { code: "TENANT_CANCELLED" });
    const parse = (s) => {
      try {
        return JSON.parse(s ?? "[]");
      } catch {
        return [];
      }
    };
    req.auth = {
      userId: claims.uid,
      tenantId: claims.tid,
      memberId: member.member_id,
      role: member.role,
      isOwner: Boolean(member.is_owner),
      permissions: [...parse(member.permissions), ...parse(member.extra_permissions)],
      platformAdmin: Boolean(member.is_platform_admin),
      tenantStatus: member.tenant_status,
      onboarded: isOnboarded(member.onboarding),
    };
    next();
  } catch (error) {
    next(error);
  }
};

/** Middleware: exige un permiso (ej. "catalog.write"). El dueño siempre pasa. */
export const requirePermission = (needed) => (req, _res, next) => {
  if (req.auth?.isOwner || grants(req.auth?.permissions, needed)) return next();
  return next(new HttpError(403, "No tienes permiso para esta acción.", { code: "FORBIDDEN" }));
};

export const requirePlatformAdmin = (req, _res, next) =>
  req.auth?.platformAdmin ? next() : next(new HttpError(403, "Solo el equipo de la plataforma puede hacer esto.", { code: "FORBIDDEN" }));
