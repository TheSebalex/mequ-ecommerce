const path = require('node:path');

// CSP defensiva: no restringe scripts (Next y la analítica los necesitan) pero cierra los vectores que el código
// de un comerciante podría intentar: plugins, <base>, formularios hacia otros sitios y marcos de terceros.
const CSP = "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; frame-src https://www.google.com https://maps.google.com https://www.openstreetmap.org https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com";

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Los bloques viven en un paquete local (JSX sin compilar): Next debe transpilarlo.
  transpilePackages: ['@ecom/storefront-blocks', '@ecom/pos-core'],
  images: { unoptimized: true },
  // sanitize-html (CJS) requiere htmlparser2 (ESM) y vive en el paquete local, fuera de este proyecto.
  experimental: { esmExternals: 'loose' },
  webpack(config) {
    // El paquete local se enlaza por symlink fuera de este proyecto: sin esto buscaría React junto a sus fuentes
    // y cargaría una segunda copia. Una sola instancia de React para toda la app.
    config.resolve.alias = {
      ...config.resolve.alias,
      react: path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
    };
    return config;
  },
  async headers() {
    return [{ source: '/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Content-Security-Policy', value: CSP }] }];
  },
};
