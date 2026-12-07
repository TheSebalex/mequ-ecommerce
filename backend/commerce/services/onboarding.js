// Registro con recorrido OBLIGATORIO. El comercio no puede usar el panel (ni los POS) hasta completar todos los
// pasos; el último es el tour guiado del panel. El estado vive en tenants.onboarding (JSON):
//   { steps: { business: { at }, currency: { at }, ... }, tour_completed: bool, completed_at: iso|null }
import { parseJson } from "../lib.js";

export const ONBOARDING_STEPS = [
  { key: "business", title: "Tu negocio", hint: "RIF, razón social y tipo de contribuyente" },
  { key: "currency", title: "Moneda y tasa", hint: "Precios en dólares con conversión a bolívares" },
  { key: "location", title: "Sede principal", hint: "Dónde vendes y despachas" },
  { key: "template", title: "Plantilla de tu tienda", hint: "Elige una de las 4 plantillas base" },
  { key: "product", title: "Tu primer producto", hint: "Para ver cómo queda tu tienda" },
  { key: "payments", title: "Formas de pago", hint: "Pago Móvil, divisas, efectivo…" },
  { key: "tour", title: "Recorrido por el panel", hint: "Conoce cada sección (obligatorio)" },
];

export const STEP_KEYS = ONBOARDING_STEPS.map((s) => s.key);

export const emptyOnboarding = () => ({ steps: {}, tour_completed: false, completed_at: null });

export const readOnboarding = (raw) => {
  const o = parseJson(raw, null);
  return o && typeof o === "object" ? { ...emptyOnboarding(), ...o, steps: o.steps ?? {} } : emptyOnboarding();
};

/** Resumen para la API: pasos con su estado, siguiente paso pendiente y si ya terminó. */
export const summarize = (raw) => {
  const o = readOnboarding(raw);
  const steps = ONBOARDING_STEPS.map((s) => ({ ...s, done: Boolean(o.steps[s.key]) }));
  const next = steps.find((s) => !s.done)?.key ?? null;
  return { steps, next, completed: next === null, tour_completed: Boolean(o.tour_completed), completed_at: o.completed_at ?? null };
};

export const isOnboarded = (raw) => summarize(raw).completed;

/** Marca un paso como hecho (idempotente) y, si ya están todos, fija completed_at. */
export const markStep = async (db, tenantId, key) => {
  if (!STEP_KEYS.includes(key)) throw new Error(`Paso desconocido: ${key}`);
  const row = await db.one("SELECT onboarding FROM dbo.tenants WHERE id = @tid", { tid: tenantId });
  const o = readOnboarding(row?.onboarding);
  if (!o.steps[key]) o.steps[key] = { at: new Date().toISOString() };
  if (key === "tour") o.tour_completed = true;
  const done = STEP_KEYS.every((k) => o.steps[k]);
  if (done && !o.completed_at) o.completed_at = new Date().toISOString();
  await db.query("UPDATE dbo.tenants SET onboarding = @o WHERE id = @tid", { o: JSON.stringify(o), tid: tenantId });
  return summarize(o);
};
