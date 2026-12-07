// robots.txt por tienda: el comerciante puede personalizarlo; por defecto bloquea carrito/checkout/pedidos.
import { apiGet, hostFromReq } from '../lib/api.js';

export async function getServerSideProps({ req, res, query }) {
  const host = hostFromReq(req);
  const proto = req.headers['x-forwarded-proto'] || (host.startsWith('localhost') || host.includes('.localhost') ? 'http' : 'https');
  let body = `User-agent: *\nDisallow: /carrito\nDisallow: /checkout\nDisallow: /pedido/\nDisallow: /api/\nSitemap: ${proto}://${host}/sitemap.xml\n`;
  try {
    const store = await apiGet('/public/store', req, query);
    if (store.settings.robotsTxt) body = String(store.settings.robotsTxt).slice(0, 4000);
  } catch {
    res.statusCode = 404;
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600');
  res.write(body);
  res.end();
  return { props: {} };
}

export default function Robots() {
  return null;
}
