// Proxy del checkout hacia la API: el navegador solo habla con su propio dominio (sin CORS, sirve igual en
// dominios personalizados) y el servidor agrega el host real para que la API resuelva el comercio.
import { API_URL, buildStoreQuery } from '../../lib/api.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const upstream = await fetch(`${API_URL}/public/checkout?${buildStoreQuery(req, req.query)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body ?? {}),
    });
    const data = await upstream.json().catch(() => ({}));
    return res.status(upstream.status).json(data);
  } catch {
    return res.status(503).json({ error: 'No pudimos procesar tu pedido ahora. Inténtalo de nuevo.' });
  }
}
