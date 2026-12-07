// sitemap.xml por tienda (cada dominio sirve el suyo).
import { apiGet, hostFromReq } from '../lib/api.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function getServerSideProps({ req, res, query }) {
  try {
    const map = await apiGet('/public/sitemap', req, query);
    const host = hostFromReq(req);
    const proto = req.headers['x-forwarded-proto'] || (host.startsWith('localhost') || host.includes('.localhost') ? 'http' : 'https');
    const urls = [...map.pages, ...map.products, ...map.categories];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((u) => `  <url><loc>${esc(`${proto}://${host}${u.path === '/' ? '' : u.path}`)}</loc>${u.updatedAt ? `<lastmod>${new Date(u.updatedAt).toISOString()}</lastmod>` : ''}</url>`)
      .join('\n')}\n</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    res.write(xml);
  } catch {
    res.statusCode = 404;
  }
  res.end();
  return { props: {} };
}

export default function Sitemap() {
  return null;
}
