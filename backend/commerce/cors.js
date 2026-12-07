// Política de orígenes de la API.
//
// Antes: cors({ origin: true, credentials: true }) con cookie SameSite=None. Eso refleja CUALQUIER origen
// con credenciales: un sitio ajeno podía hacer peticiones como el usuario con sesión (la cookie viaja
// sola) y LEER las respuestas (perfil, órdenes, facturación).
//
// Ahora, en producción:
//   1. CORS solo concede acceso (y lectura de respuestas) a los orígenes de la lista blanca.
//   2. Una petición que ESCRIBE (POST/PUT/PATCH/DELETE) desde un origen de navegador que no está en la
//      lista se rechaza con 403 antes de llegar a ningún controlador. CORS por sí solo no basta: una
//      subida multipart es una "petición simple" que el navegador envía sin preflight y el servidor
//      ejecutaría igual aunque el sitio ajeno no pueda leer la respuesta (CSRF).
//   Sin cabecera Origin (app móvil, curl, servidor a servidor) todo sigue igual: no es un navegador.
//   Un origen que coincide con el host al que llegó la petición es el mismo sitio y siempre pasa.
//
// Lista blanca: COMMERCE_ADMIN_URL, FRONTEND_URL y CORS_ORIGINS (separados por coma), en producción. En desarrollo (NODE_ENV distinto de "production") no se restringe nada, para
// poder abrir el panel desde localhost o desde el teléfono en la red local.
//   CORS_ORIGIN_GUARD=false  apaga solo el rechazo de escrituras (no el CORS), por si hace falta.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const DEFAULT_PRODUCTION_ORIGINS = [];

const clean = (value) => String(value ?? "").trim().replace(/\/+$/, "");

const hostOf = (origin) => {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
};

export const buildCorsPolicy = (env = process.env) => {
  const production = env.NODE_ENV === "production";

  const allowed = new Set(
    [
      env.FRONTEND_URL,
      env.COMMERCE_ADMIN_URL,
      ...String(env.CORS_ORIGINS || "").split(","),
      ...(production ? DEFAULT_PRODUCTION_ORIGINS : []),
    ]
      .map(clean)
      .filter(Boolean),
  );

  const isAllowedOrigin = (origin) => allowed.has(clean(origin));

  const corsOptions = {
    credentials: true,
    // Sin Origin (no es un navegador) o en desarrollo: se permite. En producción, solo la lista blanca.
    origin: (origin, callback) => callback(null, !origin || !production || isAllowedOrigin(origin)),
  };

  const guardEnabled = production && String(env.CORS_ORIGIN_GUARD ?? "true").toLowerCase() !== "false";

  const originGuard = (req, res, next) => {
    const origin = req.headers.origin;
    if (!guardEnabled || !origin || SAFE_METHODS.has(req.method) || isAllowedOrigin(origin)) return next();

    // Mismo sitio: el origen coincide con el host de la petición (nginx lo reenvía en X-Forwarded-Host).
    const requestHost = req.headers["x-forwarded-host"] || req.headers.host;
    if (requestHost && hostOf(origin) === String(requestHost).split(",")[0].trim()) return next();

    return res.status(403).json({ error: "Origen no permitido." });
  };

  return { corsOptions, originGuard, isAllowedOrigin, allowedOrigins: allowed };
};
