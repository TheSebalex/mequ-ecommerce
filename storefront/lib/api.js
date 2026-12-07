// Cliente de la API v2 para el servidor de Next (getServerSideProps) y para el navegador (checkout).
// Siempre manda el `host` real de la petición: la API resuelve el comercio por dominio.

export const API_URL = (process.env.COMMERCE_API_URL || 'http://localhost:3000/v2').replace(/\/$/, '');
// El navegador llama a la misma API; en producción suele estar detrás del mismo dominio (/api/v2).
export const PUBLIC_API_URL = (process.env.NEXT_PUBLIC_COMMERCE_API_URL || API_URL).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Host de la petición: X-Forwarded-Host (proxy/Cloudflare) o Host. En desarrollo permite ?tenant=<slug>. */
export const hostFromReq = (req) => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();

const devTenant = (req, query) => (process.env.NODE_ENV === 'production' ? '' : String(query?.tenant || process.env.STORE_DEV_TENANT || '').toLowerCase());

export const buildStoreQuery = (req, query = {}, extra = {}) => {
  const params = new URLSearchParams();
  params.set('host', hostFromReq(req));
  const tenant = devTenant(req, query);
  if (tenant) params.set('tenant', tenant);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  return params.toString();
};

/** GET público contra la API. Lanza ApiError con el status real (404 → notFound en la página). */
export const apiGet = async (path, req, query, extra) => {
  const url = `${API_URL}${path}${path.includes('?') ? '&' : '?'}${buildStoreQuery(req, query, extra)}`;
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new ApiError('No se pudo contactar al servidor', 503, 'UPSTREAM');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `Error ${res.status}`, res.status, data?.code);
  return data;
};
