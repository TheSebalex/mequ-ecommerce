// Configuración del módulo de comercio unificado (API v2). Todo sale del entorno; los valores de la base de
// datos los escribe `database/apply.ps1 -AppLogins` en backend/commerce/.env (ignorado por git).
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, ".env") });

const bool = (value, fallback) => (value === undefined ? fallback : /^(1|true|yes|si)$/i.test(String(value).trim()));
const int = (value, fallback) => (Number.isFinite(Number(value)) && value !== "" && value !== undefined ? Number(value) : fallback);

export const getCommerceConfig = (env = process.env) => ({
  db: {
    server: env.COMMERCE_DB_SERVER || env.DB_SERVER || "localhost",
    name: env.COMMERCE_DB_NAME || "COMMERCE_POS",
    // Sesión de un comercio: login SIN db_owner => las políticas RLS le aplican.
    app: { user: env.COMMERCE_DB_APP_USER, password: env.COMMERCE_DB_APP_PASS },
    // Tareas de plataforma (registro, resolver dominios, crons): login en el rol rls_bypass.
    platform: { user: env.COMMERCE_DB_PLATFORM_USER, password: env.COMMERCE_DB_PLATFORM_PASS },
    poolMax: int(env.COMMERCE_DB_POOL_MAX, 10),
  },
  // Dominio base de las tiendas: <slug>.<baseDomain>. En desarrollo: "localhost:3100".
  baseDomain: (env.COMMERCE_BASE_DOMAIN || "localhost:3100").toLowerCase(),
  // URLs públicas (para correos, imágenes y enlaces del panel).
  adminUrl: (env.COMMERCE_ADMIN_URL || "http://localhost:5180").replace(/\/$/, ""),
  apiPublicUrl: (env.COMMERCE_API_PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ""),
  trialDays: int(env.COMMERCE_TRIAL_DAYS, 30),
  jwtSecret: env.COMMERCE_JWT_SECRET || null,
  // En desarrollo (sin Cloudflare) los dominios propios se marcan activos al instante.
  domainsDevAutoVerify: bool(env.COMMERCE_DOMAIN_DEV_AUTOVERIFY, false),
  isProduction: env.NODE_ENV === "production",
});

let cached;
export const commerceConfig = () => (cached ??= getCommerceConfig());
export const resetCommerceConfigForTests = () => {
  cached = undefined;
};

/** Dominio base sin puerto (el hostname guardado en tenant_domains nunca lleva puerto). */
export const baseHost = () => commerceConfig().baseDomain.split(":")[0];

/** URL pública de una tienda a partir de su hostname (en desarrollo agrega el puerto y usa http). */
export const storeUrlFor = (hostname) => {
  const [host, port] = commerceConfig().baseDomain.split(":");
  const local = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".test");
  const underBase = hostname === host || hostname.endsWith(`.${host}`);
  return `${local && underBase ? "http" : "https"}://${hostname}${underBase && port ? `:${port}` : ""}`;
};
