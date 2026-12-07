// Cliente mínimo de la API de Cloudflare for SaaS (Custom Hostnames). Solo lo que la plataforma necesita: registrar, consultar,
// revalidar y quitar el dominio de un cliente, y fijar el "fallback origin". `fetchImpl` se inyecta en las pruebas.
//
// Referencia: https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/
const API_URL = "https://api.cloudflare.com/client/v4";

// Códigos de Cloudflare que significan "ese hostname ya existe" (en esta u otra cuenta).
const DUPLICATE_CODES = new Set([1406, 1407]);

export class CloudflareError extends Error {
  constructor(message, { status = 0, codes = [] } = {}) {
    super(message);
    this.name = "CloudflareError";
    this.status = status;
    this.codes = codes;
  }

  get notFound() {
    return this.status === 404;
  }

  get duplicate() {
    return this.codes.some((code) => DUPLICATE_CODES.has(code)) || /duplicate/i.test(this.message);
  }

  // 4xx = Cloudflare rechazó lo que enviamos; lo demás (red, 5xx, 429, credenciales) es un fallo nuestro o transitorio.
  get rejected() {
    return this.status >= 400 && this.status < 500 && ![401, 403, 429].includes(this.status);
  }
}

export function createCloudflareClient({
  token,
  zoneId,
  originSni = null,
  fetchImpl = globalThis.fetch,
  baseUrl = API_URL,
  timeoutMs = 15000,
} = {}) {
  if (!token || !zoneId) throw new Error("Cloudflare: faltan CLOUDFLARE_API_TOKEN y/o CLOUDFLARE_ZONE_ID");

  const request = async (method, path, body) => {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}/zones/${zoneId}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new CloudflareError(`No se pudo contactar a Cloudflare: ${error?.message ?? error}`);
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || payload?.success === false) {
      const errors = Array.isArray(payload?.errors) ? payload.errors : [];
      throw new CloudflareError(errors[0]?.message || `Cloudflare respondió ${response.status}`, {
        status: response.status,
        codes: errors.map((error) => Number(error?.code)).filter(Number.isFinite),
      });
    }
    return payload?.result ?? null;
  };

  // Validación del dominio y del certificado por HTTP: se completa sola cuando el CNAME del cliente apunta al fallback origin.
  const ssl = { method: "http", type: "dv", settings: { min_tls_version: "1.2" } };

  return {
    createHostname: (hostname) =>
      request("POST", "/custom_hostnames", { hostname, ssl, ...(originSni ? { custom_origin_sni: originSni } : {}) }),
    getHostname: (id) => request("GET", `/custom_hostnames/${encodeURIComponent(id)}`),
    // Pide a Cloudflare que reintente la validación ya, sin esperar su siguiente ciclo.
    refreshHostname: (id) => request("PATCH", `/custom_hostnames/${encodeURIComponent(id)}`, { ssl }),
    deleteHostname: (id) => request("DELETE", `/custom_hostnames/${encodeURIComponent(id)}`),
    // Se ejecuta una vez al configurar la zona (scripts/setupCloudflareSaas.js).
    setFallbackOrigin: (origin) => request("PUT", "/custom_hostnames/fallback_origin", { origin }),
    getFallbackOrigin: () => request("GET", "/custom_hostnames/fallback_origin"),
  };
}
