// Tareas programadas del módulo de comercio (se arrancan desde api.js con startCommerceCrons()).
//   cada minuto   vence intenciones de pago sin cobrar y libera el stock apartado (usp_expire_payment_intents)
//   cada 30 min   sincroniza la tasa oficial BCV (USD/EUR) hacia exchange_rates (fila global, tenant_id NULL)
//   cada hora     vence suscripciones sin pago y suspende el comercio
//   cada 5 min    verifica los dominios personalizados pendientes/activos contra Cloudflare
import cron from "node-cron";
import { commerceConfig } from "./config.js";
import { dec, withPlatform } from "./db.js";
import { syncOne, tenantDomainModel } from "./routes/domains.routes.js";
import { GRACE_DAYS } from "./services/subscription.js";

const log = (msg, ...rest) => console.log(`[commerce:cron] ${msg}`, ...rest);
const guard = (name, fn) => {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (error) {
      console.error(`[commerce:cron] ${name} falló:`, error?.message ?? error);
    } finally {
      running = false;
    }
  };
};

export const expirePaymentIntents = () =>
  withPlatform(async (db) => {
    const { n } = await db.proc("dbo.usp_expire_payment_intents", { grace_seconds: 0 }, { n: "int" });
    if (n > 0) log(`${n} reserva(s) de stock liberadas por falta de pago`);
    return n;
  });

const BCV_SOURCES = [
  { code: "USD", url: "https://ve.dolarapi.com/v1/dolares/" },
  { code: "EUR", url: "https://ve.dolarapi.com/v1/euros/" },
];

/** Inserta una tasa BCV nueva solo si cambió respecto a la vigente (el historial queda completo). */
export const syncBcvRates = async (fetchImpl = globalThis.fetch) => {
  const inserted = [];
  for (const src of BCV_SOURCES) {
    try {
      const res = await fetchImpl(src.url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) continue;
      const payload = await res.json();
      const list = Array.isArray(payload) ? payload : [payload];
      const official = list.find((e) => e?.fuente === "oficial") || list[0];
      const rate = Number(official?.promedio ?? official?.venta ?? official?.compra);
      if (!Number.isFinite(rate) || rate <= 0) continue;
      await withPlatform(async (db) => {
        const last = await db.one(
          "SELECT TOP 1 rate FROM dbo.exchange_rates WHERE tenant_id IS NULL AND source = N'BCV' AND base_currency = @c AND quote_currency = N'VES' ORDER BY effective_from DESC",
          { c: src.code },
        );
        if (last && Math.abs(Number(last.rate) - rate) < 0.00000001) return;
        await db.query(
          `INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, published_at)
           VALUES (NULL, N'BCV', @c, N'VES', @r, CAST(SYSDATETIMEOFFSET() AT TIME ZONE N'Venezuela Standard Time' AS date), SYSDATETIMEOFFSET(), SYSDATETIMEOFFSET())`,
          { c: src.code, r: dec(rate, 20, 8) },
        );
        inserted.push({ currency: src.code, rate });
        log(`Tasa BCV ${src.code}: ${rate}`);
      });
    } catch (error) {
      console.warn(`[commerce:cron] BCV ${src.code}:`, error?.message ?? error);
    }
  }
  return inserted;
};

export const expireSubscriptions = () =>
  withPlatform(async (db) => {
    const rows = await db.query(
      `DECLARE @done TABLE (tenant_id uniqueidentifier);
       UPDATE s SET status = N'expired' OUTPUT inserted.tenant_id INTO @done
         FROM dbo.subscriptions s
        WHERE s.status IN (N'trialing', N'active', N'past_due')
          AND DATEADD(day, CASE WHEN s.status = N'trialing' THEN 0 ELSE @grace END, s.current_period_end) < SYSDATETIMEOFFSET();
       SELECT tenant_id FROM @done;`,
      { grace: GRACE_DAYS },
    );
    if (rows.length) {
      await db.query("UPDATE dbo.tenants SET status = N'suspended' WHERE status IN (N'trial', N'active', N'past_due') AND id IN (SELECT value FROM OPENJSON(@ids))", { ids: JSON.stringify(rows.map((r) => r.tenant_id)) });
      log(`${rows.length} suscripción(es) vencidas`);
    }
    // Activas que pasaron su fin pero siguen en gracia => past_due (avisa al panel)
    await db.query("UPDATE dbo.subscriptions SET status = N'past_due' WHERE status = N'active' AND current_period_end < SYSDATETIMEOFFSET()");
    await db.query("UPDATE t SET status = N'past_due' FROM dbo.tenants t JOIN dbo.subscriptions s ON s.tenant_id = t.id WHERE s.status = N'past_due' AND t.status = N'active'");
  });

export const checkDomains = async () => {
  const rows = await tenantDomainModel.listDue(new Date(), 50);
  for (const row of rows) {
    try {
      await syncOne(row.id);
    } catch (error) {
      console.error(`[commerce:cron] dominio ${row.hostname}:`, error?.message ?? error);
    }
  }
  return rows.length;
};

let started = false;
export const startCommerceCrons = () => {
  const cfg = commerceConfig();
  if (started || !cfg.db.app.user || process.env.COMMERCE_CRONS === "false") return false;
  started = true;
  const tz = { timezone: "America/Caracas" };
  cron.schedule("* * * * *", guard("intents", expirePaymentIntents), tz);
  cron.schedule("*/30 * * * *", guard("bcv", () => syncBcvRates()), tz);
  cron.schedule("7 * * * *", guard("subscriptions", expireSubscriptions), tz);
  cron.schedule("*/5 * * * *", guard("domains", checkDomains), tz);
  // Primera corrida al arrancar (sin bloquear el servidor).
  guard("bcv", () => syncBcvRates())();
  guard("subscriptions", expireSubscriptions)();
  log("tareas programadas activas");
  return true;
};
