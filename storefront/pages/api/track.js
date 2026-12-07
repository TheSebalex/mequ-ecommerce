import { API_URL, buildStoreQuery } from '../../lib/api.js';

export default async function handler(req, res) {
  const number = String(req.query.number ?? '').replace(/\D/g, '');
  if (!number) return res.status(400).json({ error: 'Falta el número de pedido' });
  try {
    const upstream = await fetch(`${API_URL}/public/orders/${number}?${buildStoreQuery(req, req.query, { phone: req.query.phone })}`);
    return res.status(upstream.status).json(await upstream.json().catch(() => ({})));
  } catch {
    return res.status(503).json({ error: 'No pudimos consultar el pedido ahora.' });
  }
}
