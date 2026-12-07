// Cliente de la API v2. Token en localStorage (el panel es una SPA; las apps móviles usan SecureStore).
import { ApiError, createApi } from '@ecom/pos-core';

const TOKEN_KEY = 'commerce.token';
export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* almacenamiento bloqueado */
  }
};

const raw = createApi({
  baseUrl: import.meta.env.VITE_API_URL || '/api',
  getToken,
  onUnauthorized: () => window.dispatchEvent(new Event('commerce:unauthorized')),
});

// Suscripción vencida (402) y recorrido pendiente (403) se avisan a toda la app, venga la llamada de donde venga.
const guard = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 'SUBSCRIPTION_REQUIRED') window.dispatchEvent(new Event('commerce:subscription-required'));
      if (error.code === 'ONBOARDING_REQUIRED') window.dispatchEvent(new Event('commerce:onboarding-required'));
    }
    throw error;
  }
};

export const api = {
  get: guard((p) => raw.get(`/v2${p}`)),
  post: guard((p, b) => raw.post(`/v2${p}`, b)),
  put: guard((p, b) => raw.put(`/v2${p}`, b)),
  patch: guard((p, b) => raw.patch(`/v2${p}`, b)),
  del: guard((p) => raw.del(`/v2${p}`)),
  /** Sube un archivo (multipart). No pasa por el cliente JSON. */
  async upload(path, file, fields = {}) {
    const form = new FormData();
    form.append('file', file);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch(`${import.meta.env.VITE_API_URL || '/api'}/v2${path}`, { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` }, body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error || 'No se pudo subir el archivo', { status: res.status, code: data.code });
    return data;
  },
};

export { ApiError };
export const errorMessage = (error) => (error instanceof ApiError ? error.message : error?.message || 'Ocurrió un error inesperado');
