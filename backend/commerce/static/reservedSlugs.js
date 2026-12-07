// Subdominios (<slug>.<dominio-base>) que ningún comercio puede elegir: chocan con el panel, la API, el correo o
// la propia plataforma.
//
export const RESERVED_SLUGS = new Set([
  // Rutas de la app (menu/src/App.jsx)
  "login", "register", "forgot-password", "reset-password", "verify-email", "dashboard", "admin", "panel", "app",
  "orders", "mail", "smtp", "ftp", "cdn", "store", "tienda", "shop",
  // Sitio y API (mismo dominio)
  "api", "admin", "auth", "public", "assets", "static", "health", "robots", "sitemap", "favicon",
  // Marca y soporte
  "www", "soporte", "support", "billing", "pos",
]);

export const isReservedSlug = (slug) => RESERVED_SLUGS.has(String(slug ?? "").trim().toLowerCase());

// Mismos textos que muestran las pantallas de registro y de Configuración (web y app).
export const SLUG_TAKEN_MESSAGE = "Ese enlace ya está en uso. Prueba con otro nombre o agrégale un número.";
export const SLUG_RESERVED_MESSAGE = "Ese enlace está reservado. Prueba con otro nombre.";
export const SLUG_REQUIRED_MESSAGE = "El enlace del negocio es obligatorio";
