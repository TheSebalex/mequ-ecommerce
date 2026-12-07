// Compuertas de acceso del panel y los POS:
//   requireOnboarded    el recorrido de registro es OBLIGATORIO: sin completarlo, nada del panel/POS responde.
//   requireSubscription suscripción vigente (prueba, activa o en gracia). Vencida => 402 y solo se puede pagar.
//   requireFeature      función incluida en el plan (pos, custom_domain, api…).
import { HttpError, withTenant } from "./db.js";
import { getSubscriptionState, hasFeature } from "./services/subscription.js";

export const requireOnboarded = (req, _res, next) =>
  req.auth?.onboarded
    ? next()
    : next(new HttpError(403, "Completa el recorrido de configuración para usar el panel.", { code: "ONBOARDING_REQUIRED" }));

export const requireSubscription = async (req, _res, next) => {
  try {
    const state = await withTenant(req.auth.tenantId, (db) => getSubscriptionState(db, req.auth.tenantId));
    req.subscription = state;
    if (!state.usable) {
      throw new HttpError(402, "Tu suscripción venció. Renueva tu plan para seguir usando el sistema.", { code: "SUBSCRIPTION_REQUIRED" });
    }
    next();
  } catch (error) {
    next(error);
  }
};

export const requireFeature = (feature, message) => (req, _res, next) => {
  if (hasFeature(req.subscription?.features, feature)) return next();
  return next(new HttpError(403, message ?? "Tu plan no incluye esta función. Actualiza tu plan.", { code: "FEATURE_NOT_IN_PLAN", details: { feature } }));
};
