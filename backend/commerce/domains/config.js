// Configuración de los dominios personalizados (Cloudflare for SaaS). Todo sale del entorno:
//   CLOUDFLARE_API_TOKEN          token con permiso "SSL and Certificates: Edit" sobre la zona de la plataforma
//   CLOUDFLARE_ZONE_ID            id de la zona (donde está activado Cloudflare for SaaS)
//   CUSTOM_DOMAINS_CNAME_TARGET   destino del CNAME de los clientes = "fallback origin" (por defecto domains.<COMMERCE_BASE_DOMAIN>)
//   CUSTOM_DOMAINS_ENABLED=false  apaga la función aunque haya credenciales
//   CUSTOM_DOMAINS_BLOCKLIST      dominios extra que no se pueden registrar (coma)
//   CLOUDFLARE_CUSTOM_ORIGIN_SNI  SNI que Cloudflare envía al origen (solo si el certificado del origen no cubre el dominio del cliente)
import { baseHost } from "../config.js";

const clean = (value) => String(value ?? "").trim().toLowerCase().replace(/\.+$/, "");

export const getCustomDomainsConfig = (env = process.env) => {
  const token = String(env.CLOUDFLARE_API_TOKEN ?? "").trim();
  const zoneId = String(env.CLOUDFLARE_ZONE_ID ?? "").trim();
  const disabled = String(env.CUSTOM_DOMAINS_ENABLED ?? "true").trim().toLowerCase() === "false";
  return {
    // Sin credenciales de Cloudflare (desarrollo) la función no existe, salvo COMMERCE_DOMAIN_DEV_AUTOVERIFY.
    enabled: !disabled && Boolean(token && zoneId),
    token,
    zoneId,
    cnameTarget: clean(env.CUSTOM_DOMAINS_CNAME_TARGET) || `domains.${baseHost()}`,
    platformDomain: baseHost(),
    blocklist: String(env.CUSTOM_DOMAINS_BLOCKLIST ?? "").split(",").map(clean).filter(Boolean),
    originSni: String(env.CLOUDFLARE_CUSTOM_ORIGIN_SNI ?? "").trim() || null,
  };
};
