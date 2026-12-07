// Estado de la suscripción del comercio y límites de su plan. Una cuenta nueva arranca en prueba (trialing);
// al vencer el período sin pago aprobado, el panel pasa a solo-facturación (402) y la tienda pública se oculta.
import { parseJson } from "../lib.js";

export const GRACE_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;

/**
 * @returns {{status:'trialing'|'active'|'past_due'|'expired'|'none', usable:boolean, planCode:string|null,
 *            features:object, daysLeft:number, periodEnd:string|null, trialEndsAt:string|null, subscriptionId:string|null}}
 */
export const getSubscriptionState = async (db, tenantId, now = new Date()) => {
  const row = await db.one(
    `SELECT TOP 1 s.id, s.status, s.trial_ends_at, s.current_period_end, s.cancel_at, p.code AS plan_code, p.name AS plan_name,
            p.features, pp.interval_months, pp.amount_per_month_usd, pp.id AS plan_price_id
       FROM dbo.subscriptions s
       JOIN dbo.plan_prices pp ON pp.id = s.plan_price_id
       JOIN dbo.plans p ON p.id = pp.plan_id
      WHERE s.tenant_id = @tid AND s.status IN (N'trialing', N'active', N'past_due', N'expired')
      ORDER BY s.created_at DESC`,
    { tid: tenantId },
  );
  if (!row) {
    return { status: "none", usable: false, planCode: null, planName: null, features: {}, daysLeft: 0, periodEnd: null, trialEndsAt: null, subscriptionId: null, planPriceId: null };
  }
  const end = new Date(row.current_period_end);
  const msLeft = end.getTime() - now.getTime();
  const inGrace = row.status !== "trialing" && msLeft > -GRACE_DAYS * DAY;
  let status = row.status;
  if (msLeft <= 0 && !inGrace) status = "expired";
  else if (msLeft <= 0 && row.status === "active") status = "past_due";
  return {
    status,
    usable: status === "trialing" || status === "active" || status === "past_due",
    planCode: row.plan_code,
    planName: row.plan_name,
    features: parseJson(row.features, {}),
    daysLeft: Math.max(0, Math.ceil(msLeft / DAY)),
    periodEnd: end.toISOString(),
    trialEndsAt: row.trial_ends_at ? new Date(row.trial_ends_at).toISOString() : null,
    subscriptionId: row.id,
    planPriceId: row.plan_price_id,
    intervalMonths: row.interval_months,
    amountPerMonthUsd: Number(row.amount_per_month_usd),
  };
};

/** ¿El plan incluye la función? `max_*` y `staff` son límites numéricos (null = sin límite). */
export const hasFeature = (features, key) => {
  const v = features?.[key];
  return v === true || v === "addon" || (typeof v === "number" && v > 0);
};

export const limitOf = (features, key) => {
  const v = features?.[key];
  return v === null || v === undefined ? Infinity : Number(v);
};
