// Suscripciones: planes, estado, reporte de pago del comercio y aprobación por el equipo de la plataforma.
// El pago se reporta (Pago Móvil, Zelle, USDT…) y un administrador de la plataforma lo aprueba: al aprobar se
// activa el plan y se extiende el período. (Cuando exista pasarela, solo cambia quién aprueba.)
import crypto from "node:crypto";
import { Router } from "express";
import { requireAuth, requirePlatformAdmin } from "../auth.js";
import { HttpError, dec, money, withPlatform } from "../db.js";
import { bad, id, num, oneOf, parseJson, platformRoute, str, tenantRoute } from "../lib.js";
import { loadRates, loadRatesSafe } from "../services/sales.js";
import { getSubscriptionState } from "../services/subscription.js";

export const billingRouter = Router();
export const publicPlansRouter = Router();

const plansQuery = `
  SELECT p.id AS plan_id, p.code, p.name, p.description, p.features, p.sort_index, pp.id AS price_id, pp.interval_months, pp.amount_per_month_usd
    FROM dbo.plans p LEFT JOIN dbo.plan_prices pp ON pp.plan_id = p.id AND pp.is_active = 1
   WHERE p.is_active = 1 AND p.is_public = 1 ORDER BY p.sort_index, pp.interval_months`;

const groupPlans = (rows) => {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.plan_id)) map.set(r.plan_id, { id: r.plan_id, code: r.code, name: r.name, description: r.description, features: parseJson(r.features, {}), prices: [] });
    if (r.price_id) map.get(r.plan_id).prices.push({ id: r.price_id, intervalMonths: r.interval_months, amountPerMonthUsd: Number(r.amount_per_month_usd), totalUsd: Number(r.amount_per_month_usd) * r.interval_months });
  }
  return [...map.values()];
};

/** Planes públicos (pantalla de registro y página de precios). */
publicPlansRouter.get("/", platformRoute(async (_req, _res, db) => ({ plans: groupPlans(await db.query(plansQuery)) })));

billingRouter.use(requireAuth);

billingRouter.get(
  "/",
  tenantRoute(async (req, _res, db) => {
    const subscription = await getSubscriptionState(db, req.auth.tenantId);
    const payments = await db.query(
      `SELECT TOP 20 sp.id, sp.amount_usd, sp.currency_paid, sp.amount_paid, sp.method, sp.reference, sp.status, sp.period_months, sp.paid_at, sp.reviewed_at, p.name AS [plan]
         FROM dbo.subscription_payments sp LEFT JOIN dbo.plan_prices pp ON pp.id = sp.plan_price_id LEFT JOIN dbo.plans p ON p.id = pp.plan_id ORDER BY sp.paid_at DESC`,
    );
    const rates = await loadRatesSafe(db, req.auth.tenantId, ["USD"]);
    return {
      subscription,
      plans: groupPlans(await db.query(plansQuery)),
      usdRate: rates.USD ?? null,
      payments: payments.map((p) => ({ id: p.id, plan: p.plan, amountUsd: Number(p.amount_usd), currencyPaid: p.currency_paid, amountPaid: Number(p.amount_paid), method: p.method, reference: p.reference, status: p.status, periodMonths: p.period_months, paidAt: p.paid_at, reviewedAt: p.reviewed_at })),
      paymentInstructions: {
        pagoMovil: process.env.COMMERCE_PLATFORM_PAGO_MOVIL || null,
        zelle: process.env.COMMERCE_PLATFORM_ZELLE || null,
        usdt: process.env.COMMERCE_PLATFORM_USDT || null,
      },
    };
  }),
);

/** El dueño reporta un pago de suscripción (queda pendiente de aprobación). */
billingRouter.post(
  "/pay",
  tenantRoute(async (req, res, db) => {
    if (!req.auth.isOwner) throw new HttpError(403, "Solo el dueño del comercio puede pagar la suscripción.", { code: "FORBIDDEN" });
    const b = req.body ?? {};
    const priceId = id(b.planPriceId, "planPriceId");
    const price = await db.one("SELECT pp.id, pp.interval_months, pp.amount_per_month_usd FROM dbo.plan_prices pp JOIN dbo.plans p ON p.id = pp.plan_id WHERE pp.id = @id AND pp.is_active = 1 AND p.is_active = 1", { id: priceId });
    if (!price) throw new HttpError(404, "Plan no disponible", { code: "NOT_FOUND" });
    const currency = oneOf(b.currencyPaid, ["USD", "VES", "EUR", "USDT"], { name: "Moneda", required: true });
    const method = oneOf(b.method, ["pago_movil", "transferencia", "zelle", "usdt", "efectivo"], { name: "Método", required: true });
    const reference = str(b.reference, { name: "Referencia", required: method !== "efectivo", max: 100 });
    const rates = currency === "VES" || currency === "EUR" ? await loadRates(db, req.auth.tenantId, [currency]).catch(() => ({})) : {};
    const pid = crypto.randomUUID();
    const dup = reference ? await db.one("SELECT 1 AS x FROM dbo.subscription_payments WHERE reference = @r AND method = @m AND status <> N'rejected'", { r: reference, m: method }) : null;
    if (dup) throw new HttpError(409, "Esa referencia de pago ya fue reportada.", { code: "DUPLICATE" });
    await db.query(
      `INSERT INTO dbo.subscription_payments (id, tenant_id, subscription_id, plan_price_id, amount_usd, currency_paid, amount_paid, exchange_rate, method, reference, proof_media_id, period_months)
       VALUES (@id, @t, @sub, @price, @usd, @cur, @amt, @rate, @m, @ref, @proof, @months)`,
      {
        id: pid, t: req.auth.tenantId, sub: (await getSubscriptionState(db, req.auth.tenantId)).subscriptionId, price: priceId, usd: money(Number(price.amount_per_month_usd) * price.interval_months),
        cur: currency, amt: money(num(b.amountPaid, { name: "Monto pagado", required: true, min: 0.01, max: 1e12 })), rate: dec(rates[currency] ?? null, 20, 8), m: method, ref: reference,
        proof: b.proofMediaId ? id(b.proofMediaId, "proofMediaId") : null, months: price.interval_months,
      },
    );
    res.status(201);
    return { id: pid, status: "pending" };
  }),
);

// ---- administración de la plataforma ------------------------------------------------------------------
billingRouter.get(
  "/admin/payments",
  requirePlatformAdmin,
  platformRoute(async (req, _res, db) => ({
    items: await db.query(
      `SELECT sp.id, sp.tenant_id, t.trade_name AS tenant, t.slug, sp.amount_usd, sp.currency_paid, sp.amount_paid, sp.method, sp.reference, sp.status, sp.period_months, sp.paid_at, p.name AS [plan]
         FROM dbo.subscription_payments sp JOIN dbo.tenants t ON t.id = sp.tenant_id LEFT JOIN dbo.plan_prices pp ON pp.id = sp.plan_price_id LEFT JOIN dbo.plans p ON p.id = pp.plan_id
        WHERE (@s IS NULL OR sp.status = @s) ORDER BY sp.paid_at DESC`,
      { s: oneOf(req.query.status, ["pending", "approved", "rejected", "refunded"], { name: "Estado", fallback: "pending" }) },
    ),
  })),
);

billingRouter.post(
  "/admin/payments/:id/review",
  requirePlatformAdmin,
  platformRoute(async (req, _res, db) => {
    const decision = oneOf(req.body?.decision, ["approve", "reject"], { name: "Decisión", required: true });
    return db.tx(async (tx) => {
      const pay = await tx.one("SELECT * FROM dbo.subscription_payments WITH (UPDLOCK) WHERE id = @id", { id: id(req.params.id) });
      if (!pay) throw new HttpError(404, "Pago no encontrado", { code: "NOT_FOUND" });
      if (pay.status !== "pending") throw new HttpError(409, "Ese pago ya fue revisado.", { code: "INVALID_STATE" });
      await tx.query("UPDATE dbo.subscription_payments SET status = @s, reviewed_by = @u, reviewed_at = SYSDATETIMEOFFSET() WHERE id = @id", { s: decision === "approve" ? "approved" : "rejected", u: req.auth.userId, id: pay.id });
      if (decision === "reject") return { status: "rejected" };
      const months = pay.period_months ?? 1;
      // Si aún queda tiempo vigente el nuevo período se suma al final; si ya venció, empieza hoy.
      await tx.query(
        `DECLARE @from datetimeoffset(3) = SYSDATETIMEOFFSET();
         UPDATE s SET plan_price_id = COALESCE(@price, s.plan_price_id), status = N'active', trial_ends_at = NULL, cancel_at = NULL,
                current_period_start = CASE WHEN s.current_period_end > @from THEN s.current_period_end ELSE @from END,
                current_period_end = DATEADD(month, @months, CASE WHEN s.current_period_end > @from THEN s.current_period_end ELSE @from END)
           FROM dbo.subscriptions s WHERE s.tenant_id = @t AND s.status IN (N'trialing', N'active', N'past_due', N'expired');
         UPDATE dbo.tenants SET status = N'active' WHERE id = @t;`,
        { t: pay.tenant_id, price: pay.plan_price_id, months },
      );
      return { status: "approved" };
    });
  }),
);

export { bad, withPlatform };
