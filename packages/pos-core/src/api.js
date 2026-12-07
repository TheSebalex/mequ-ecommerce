// Cliente HTTP mínimo de la API v2 para los POS (móvil y escritorio) y la app administrativa.
// Usa fetch (existe en React Native, Electron y navegadores). El token se guarda con el almacenamiento
// que cada app inyecte (SecureStore / localStorage).

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** Sin respuesta del servidor (red caída, timeout): la venta debe quedar en la cola offline. */
  get isNetwork() {
    return this.status === 0;
  }
  /** El servidor entendió y rechazó (reglas de negocio): reintentar no sirve. */
  get isPermanent() {
    return this.status >= 400 && this.status < 500 && this.status !== 401 && this.status !== 408 && this.status !== 429;
  }
}

export const createApi = ({ baseUrl, getToken, onUnauthorized, timeoutMs = 20000, fetchImpl = globalThis.fetch } = {}) => {
  const request = async (method, path, body) => {
    const token = await getToken?.();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      throw new ApiError(error?.name === 'AbortError' ? 'Tiempo de espera agotado' : 'Sin conexión con el servidor');
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      if (res.status === 401) onUnauthorized?.();
      throw new ApiError(data?.error ?? `Error ${res.status}`, { status: res.status, code: data?.code ?? null, details: data?.details ?? null });
    }
    return data;
  };
  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body ?? {}),
    put: (path, body) => request('PUT', path, body ?? {}),
    patch: (path, body) => request('PATCH', path, body ?? {}),
    del: (path) => request('DELETE', path),
  };
};

/** Adaptador para la cola offline: envía una venta y clasifica el resultado. */
export const sendSale = (api) => async (sale) => {
  try {
    await api.post('/v2/pos/sales', sale);
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.isPermanent) return { ok: false, permanent: true, error: error.message };
    return { ok: false, error: error?.message ?? 'Sin conexión' };
  }
};
