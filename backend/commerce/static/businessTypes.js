// Tipos de negocio (users.business_type). El cliente lo elige al registrarse y el
// superadmin lo puede corregir en Usuarios. Es una lista cerrada: el código es lo que
// se guarda en BD; etiquetas, íconos y colores son solo UI. Espejo en
// menu/src/utils/businessTypes.js -- si agregas un rubro aquí, agrégalo allí (no
// requiere migración: la columna no tiene CHECK).
//
// Cada rubro pertenece a una familia, que decide qué datos le importan al superadmin:
//   food     -> Gastronomía (órdenes, mesas, meseros)
//   commerce -> Comercio    (productos, fotos, inventario)
//   services -> Servicios   (visitas, cotizaciones por WhatsApp)
//
// `preset` es la configuración sugerida del menú para el rubro, la que aplica el botón
// "Aplicar configuración sugerida" del superadmin (POST /admin/users/:id/apply-preset):
//   layout_model    modelo de menú público (ver LAYOUT_MODELS en el panel)
//   tables_enabled  modo Mesas en Órdenes
//   portfolio_mode  catálogo sin precios ni pedidos, cotización por WhatsApp
// `other` no tiene preset: no hay nada razonable que sugerir.
export const BUSINESS_TYPES = [
  { code: "restaurant", family: "food", preset: { layout_model: "FOOD", tables_enabled: true, portfolio_mode: false } },
  { code: "cafe", family: "food", preset: { layout_model: "FOOD", tables_enabled: true, portfolio_mode: false } },
  { code: "bakery", family: "food", preset: { layout_model: "CARDS", tables_enabled: false, portfolio_mode: false } },
  { code: "pastry", family: "food", preset: { layout_model: "CARDS", tables_enabled: false, portfolio_mode: false } },
  { code: "icecream", family: "food", preset: { layout_model: "FOOD", tables_enabled: false, portfolio_mode: false } },
  { code: "clothing", family: "commerce", preset: { layout_model: "CLOTHES", tables_enabled: false, portfolio_mode: false } },
  { code: "jewelry", family: "commerce", preset: { layout_model: "CARDS", tables_enabled: false, portfolio_mode: false } },
  { code: "tech", family: "commerce", preset: { layout_model: "TECH", tables_enabled: false, portfolio_mode: false } },
  { code: "florist", family: "commerce", preset: { layout_model: "CARDS", tables_enabled: false, portfolio_mode: false } },
  { code: "barbershop", family: "services", preset: { layout_model: "ROWS", tables_enabled: false, portfolio_mode: true } },
  { code: "workshop", family: "services", preset: { layout_model: "ROWS", tables_enabled: false, portfolio_mode: true } },
  { code: "other", family: "services", preset: null },
];

export const BUSINESS_TYPE_CODES = BUSINESS_TYPES.map((type) => type.code);

export const getBusinessType = (code) =>
  BUSINESS_TYPES.find((type) => type.code === String(code ?? "").trim().toLowerCase()) || null;

// Valida el rubro recibido del cliente.
//   undefined        -> { value: undefined }  (el campo no vino: no se toca)
//   null / "" / "  " -> { value: null }       (sin clasificar)
//   código válido    -> { value: "<código>" }
//   cualquier otro   -> { error }
export const parseBusinessType = (input) => {
  if (input === undefined) return { value: undefined };
  if (input === null) return { value: null };
  const code = String(input).trim().toLowerCase();
  if (!code) return { value: null };
  if (!BUSINESS_TYPE_CODES.includes(code)) {
    return { error: `Tipo de negocio inválido: ${input}. Usa: ${BUSINESS_TYPE_CODES.join(", ")}` };
  }
  return { value: code };
};
