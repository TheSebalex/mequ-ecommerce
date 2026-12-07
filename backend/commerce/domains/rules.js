import { domainToASCII } from "node:url";

// Reglas puras de los dominios personalizados: validar el nombre, interpretar el estado que informa
// Cloudflare y decidir cómo cambia el registro tras cada verificación. Nada de esto toca la red ni la
// base de datos, así que se prueba sin dobles (ver utils/customDomainsSync.js para lo que sí las usa).

export const STATUS = Object.freeze({
  PENDING: "pending",
  ACTIVE: "active",
  ERROR: "error",
  DISABLED: "disabled",
});

// Un dominio activo no cae a error por un solo fallo: se toleran fallas pasajeras.
export const FAILED_CHECKS_BEFORE_ERROR = 3;
// Un dominio nuevo que no se valida en este tiempo pasa a error (se sigue reintentando).
export const PENDING_TIMEOUT_MS = 72 * 60 * 60 * 1000;

// Cada cuánto se revisa cada estado (ver listDue en el modelo).
export const RECHECK_MS = Object.freeze({
  [STATUS.PENDING]: 0, // en cada corrida del cron
  [STATUS.ERROR]: 60 * 60 * 1000,
  [STATUS.ACTIVE]: 24 * 60 * 60 * 1000,
});

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Sufijos que nunca son un dominio público de un cliente.
const INTERNAL_SUFFIXES = [".local", ".localhost", ".internal", ".invalid", ".test", ".example"];

// "https://Menu.MiNegocio.com/carta?x=1" -> "tienda.minegocio.com". Acepta que peguen una URL entera. IDN a punycode.
// Devuelve "" si no se puede interpretar.
export const normalizeHostname = (raw) => {
  let value = String(raw ?? "").trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/)[0].replace(/\.+$/, "");
  if (!value) return "";
  return domainToASCII(value);
};

const isOrSubdomainOf = (hostname, domain) => hostname === domain || hostname.endsWith(`.${domain}`);

/**
 * @returns {{ hostname: string } | { error: string }}
 * @param {string} raw
 * @param {{ platformDomain?: string, cnameTarget?: string, blocklist?: string[] }} [options]
 */
export const validateHostname = (raw, { platformDomain = "", cnameTarget = "", blocklist = [] } = {}) => {
  if (!String(raw ?? "").trim()) return { error: "Escribe el dominio de tu tienda." };

  const hostname = normalizeHostname(raw);
  if (!hostname) return { error: "Ese dominio no es válido. Ejemplo: tienda.minegocio.com" };
  if (hostname.length > 253) return { error: "El dominio es demasiado largo." };

  const labels = hostname.split(".");
  if (labels.length < 2) return { error: "Escribe el dominio completo, por ejemplo tienda.minegocio.com" };
  if (!labels.every((label) => LABEL.test(label))) {
    return { error: "El dominio solo puede tener letras, números y guiones, sin espacios ni símbolos." };
  }
  const tld = labels[labels.length - 1];
  // Un TLD numérico es una IP (192.168.0.1), no un dominio.
  if (tld.length < 2 || /^\d+$/.test(tld)) return { error: "Escribe un dominio, no una dirección IP." };
  if (INTERNAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return { error: "Ese dominio no se puede usar. Escribe un dominio público." };
  }

  const reserved = [platformDomain, cnameTarget, ...blocklist].map((value) => String(value ?? "").trim().toLowerCase()).filter(Boolean);
  if (reserved.some((domain) => isOrSubdomainOf(hostname, domain))) {
    return { error: "Ese dominio pertenece a la plataforma y no se puede usar." };
  }

  return { hostname };
};

// Lo que Cloudflare informa de un Custom Hostname -> { state, error }.
//   active   el hostname Y el certificado están activos: ya se sirve por HTTPS
//   error    algo no va a resolverse solo (movido, bloqueado, validación vencida)
//   pending  todavía validando (el cliente aún no apunta el DNS, o se está emitiendo el certificado)
const HOST_FAILED = new Set(["blocked", "pending_blocked", "moved", "deleted", "pending_deletion"]);
const SSL_FAILED = new Set([
  "initializing_timed_out",
  "validation_timed_out",
  "issuance_timed_out",
  "deployment_timed_out",
  "expired",
  "deleted",
]);

const cleanMessage = (value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

export const interpretCloudflare = (result) => {
  if (!result || typeof result !== "object") {
    return { state: STATUS.ERROR, error: "Cloudflare no encontró este dominio. Quítalo y vuelve a conectarlo." };
  }
  const hostStatus = result.status;
  const sslStatus = result.ssl?.status;

  if (hostStatus === "active" && sslStatus === "active") return { state: STATUS.ACTIVE, error: null };

  if (HOST_FAILED.has(hostStatus)) {
    return {
      state: STATUS.ERROR,
      error:
        hostStatus === "moved"
          ? "El dominio dejó de apuntar a la tienda. Vuelve a crear el registro DNS."
          : "Este dominio no se puede validar. Quítalo y vuelve a conectarlo, o escríbenos.",
    };
  }
  if (SSL_FAILED.has(sslStatus)) {
    return {
      state: STATUS.ERROR,
      error: "No pudimos validar el dominio a tiempo. Revisa el registro DNS y pulsa «Verificar ahora».",
    };
  }

  const hint = [...(result.verification_errors ?? []), ...(result.ssl?.validation_errors ?? []).map((e) => e?.message)]
    .map(cleanMessage)
    .find(Boolean);
  return { state: STATUS.PENDING, error: hint || null };
};

// Campos de Cloudflare que se guardan junto al registro.
export const cloudflareFields = (result) => ({
  cf_id: result?.id ?? null,
  ssl_status: result?.ssl?.status ? String(result.ssl.status).slice(0, 40) : null,
  ownership_txt_name: result?.ownership_verification?.name ?? null,
  ownership_txt_value: result?.ownership_verification?.value ?? null,
});

/**
 * Cómo cambia el registro tras una verificación. Devuelve el parche a guardar (nunca muta `row`).
 * @param {{ status: string, failed_checks?: number, created_at?: Date|string, verified_at?: Date|null }} row
 * @param {{ state: string, error: string|null }} interpreted  resultado de interpretCloudflare
 */
export const applyCheck = (row, interpreted, now = new Date()) => {
  const patch = { last_checked_at: now };
  const failedChecks = Number(row.failed_checks) || 0;

  if (interpreted.state === STATUS.ACTIVE) {
    return { ...patch, status: STATUS.ACTIVE, failed_checks: 0, last_error: null, verified_at: row.verified_at ?? now };
  }

  if (row.status === STATUS.ACTIVE) {
    const failed = failedChecks + 1;
    if (failed >= FAILED_CHECKS_BEFORE_ERROR) {
      return {
        ...patch,
        status: STATUS.ERROR,
        failed_checks: failed,
        last_error: interpreted.error || "El dominio dejó de apuntar a la tienda. Revisa el registro DNS.",
      };
    }
    return { ...patch, failed_checks: failed };
  }

  if (interpreted.state === STATUS.ERROR) {
    return { ...patch, status: STATUS.ERROR, last_error: interpreted.error };
  }

  const age = row.created_at ? now.getTime() - new Date(row.created_at).getTime() : 0;
  if (age > PENDING_TIMEOUT_MS) {
    return {
      ...patch,
      status: STATUS.ERROR,
      last_error: "Llevamos más de 72 horas sin detectar el registro DNS. Revísalo con tu proveedor de dominio.",
    };
  }
  return { ...patch, status: STATUS.PENDING, last_error: interpreted.error };
};

// ¿Este cambio de estado merece un correo? Solo al quedar activo y al caer en error.
export const notificationFor = (previousStatus, nextStatus) =>
  nextStatus !== previousStatus && (nextStatus === STATUS.ACTIVE || nextStatus === STATUS.ERROR) ? nextStatus : null;

// Lo que ve el panel y el menú: sin ids ni campos internos.
export const publicDomain = (row) =>
  row
    ? {
        hostname: row.hostname,
        status: row.status,
        last_error: row.last_error ?? null,
        verified_at: row.verified_at ?? null,
        last_checked_at: row.last_checked_at ?? null,
        // El registro TXT solo sirve mientras el dominio no está activo.
        ownership:
          row.status !== STATUS.ACTIVE && row.ownership_txt_name && row.ownership_txt_value
            ? { name: row.ownership_txt_name, value: row.ownership_txt_value }
            : null,
      }
    : null;
