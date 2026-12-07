// Recorrido obligatorio posterior al registro. Cada paso valida, guarda su configuración real (no es un
// formulario aparte) y se marca como hecho; el último es el tour del panel. Mientras falte alguno, requireOnboarded
// bloquea el resto de la API con 403 ONBOARDING_REQUIRED.
import { Router } from "express";
import { templateCatalog, suggestTemplate } from "@ecom/storefront-blocks/templates";
import { requireAuth } from "../auth.js";
import { HttpError, dec } from "../db.js";
import { bad, bool, num, oneOf, str, tenantRoute } from "../lib.js";
import { ONBOARDING_STEPS, STEP_KEYS, markStep, readOnboarding, summarize } from "../services/onboarding.js";
import { createProduct } from "../services/catalog.js";
import { applyTemplate } from "../services/storefront.js";

export const onboardingRouter = Router();
export const publicTemplatesRouter = Router();

/** Catálogo de las 4 plantillas base (público: lo muestra también la pantalla de registro). */
publicTemplatesRouter.get("/", (req, res) => {
  res.json({ templates: templateCatalog(), suggested: suggestTemplate(req.query.businessType) });
});

onboardingRouter.use(requireAuth);

const state = async (db, tenantId) => {
  const t = await db.one(
    `SELECT t.trade_name, t.legal_name, t.rif, t.fiscal_address, t.phone, t.business_type, t.onboarding,
            s.pricing_currency, s.rate_source, s.is_special_taxpayer, s.prices_include_tax, s.show_ves_prices, s.default_location_id
       FROM dbo.tenants t JOIN dbo.tenant_settings s ON s.tenant_id = t.id WHERE t.id = @id`,
    { id: tenantId },
  );
  return { ...summarize(t.onboarding), prefill: t };
};

onboardingRouter.get(
  "/",
  tenantRoute(async (req, _res, db) => {
    const { prefill, ...summary } = await state(db, req.auth.tenantId);
    const location = prefill.default_location_id
      ? await db.one("SELECT name, address, city, state, phone, sells_in_person, ships_orders, local_delivery, is_pickup_point FROM dbo.locations WHERE id = @id", { id: prefill.default_location_id })
      : null;
    const methods = await db.query("SELECT id, name, method_type, currency, is_active, account_details FROM dbo.payment_methods ORDER BY sort_index");
    const theme = await db.one("SELECT TOP 1 base_template FROM dbo.themes WHERE is_active = 1");
    const products = await db.one("SELECT COUNT(*) AS n FROM dbo.products WHERE deleted_at IS NULL");
    return {
      ...summary,
      allSteps: ONBOARDING_STEPS,
      suggestedTemplate: suggestTemplate(prefill.business_type),
      current: {
        business: { tradeName: prefill.trade_name, legalName: prefill.legal_name, rif: prefill.rif, fiscalAddress: prefill.fiscal_address, phone: prefill.phone, businessType: prefill.business_type, isSpecialTaxpayer: Boolean(prefill.is_special_taxpayer) },
        currency: { pricingCurrency: prefill.pricing_currency, rateSource: prefill.rate_source, showVesPrices: Boolean(prefill.show_ves_prices), pricesIncludeTax: Boolean(prefill.prices_include_tax) },
        location,
        template: theme?.base_template ?? null,
        products: products.n,
        payments: methods,
      },
    };
  }),
);

onboardingRouter.post(
  "/business",
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const tradeName = str(b.tradeName, { name: "Nombre comercial", required: true, min: 2, max: 80 });
    const legalName = str(b.legalName, { name: "Razón social", max: 255 }) ?? tradeName;
    const rif = str(b.rif, { name: "RIF", max: 20, pattern: /^[VEJGPCvejgpc]-?\d{6,9}-?\d?$/, patternMessage: "RIF: usa el formato J-12345678-9" })?.toUpperCase() ?? null;
    const fiscalAddress = str(b.fiscalAddress, { name: "Dirección fiscal", max: 500 });
    const phone = str(b.phone, { name: "Teléfono", max: 30 });
    const special = bool(b.isSpecialTaxpayer);
    await db.query(
      `UPDATE dbo.tenants SET trade_name = @trade, legal_name = @legal, rif = @rif, fiscal_address = @addr, phone = COALESCE(@phone, phone) WHERE id = @tid;
       UPDATE dbo.tenant_settings SET is_special_taxpayer = @special WHERE tenant_id = @tid;`,
      { trade: tradeName, legal: legalName, rif, addr: fiscalAddress, phone, special, tid: req.auth.tenantId },
    );
    return markStep(db, req.auth.tenantId, "business");
  }),
);

onboardingRouter.post(
  "/currency",
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const pricing = oneOf(b.pricingCurrency, ["USD", "EUR"], { name: "Moneda de precios", fallback: "USD" });
    const source = oneOf(b.rateSource, ["BCV", "custom"], { name: "Fuente de la tasa", fallback: "BCV" });
    const customRate = source === "custom" ? num(b.customRate, { name: "Tasa propia", required: true, min: 0.0001, max: 100000000 }) : null;
    await db.query(
      `UPDATE dbo.tenant_settings SET pricing_currency = @cur, rate_source = @src, show_ves_prices = @ves, prices_include_tax = @inc WHERE tenant_id = @tid`,
      { cur: pricing, src: source, ves: bool(b.showVesPrices, true), inc: bool(b.pricesIncludeTax, true), tid: req.auth.tenantId },
    );
    if (customRate) {
      await db.query(
        `INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, created_by)
         VALUES (@tid, N'custom', @cur, N'VES', @rate, CAST(SYSDATETIMEOFFSET() AS date), SYSDATETIMEOFFSET(), @uid)`,
        { tid: req.auth.tenantId, cur: pricing, rate: dec(customRate, 20, 8), uid: req.auth.userId },
      );
    }
    return markStep(db, req.auth.tenantId, "currency");
  }),
);

onboardingRouter.post(
  "/location",
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const name = str(b.name, { name: "Nombre de la sede", required: true, min: 2, max: 120 });
    const settings = await db.one("SELECT default_location_id FROM dbo.tenant_settings WHERE tenant_id = @tid", { tid: req.auth.tenantId });
    if (!settings?.default_location_id) throw new HttpError(409, "El comercio no tiene sede principal.", { code: "INVALID_STATE" });
    await db.query(
      `UPDATE dbo.locations SET name = @name, address = @addr, city = @city, state = @state, phone = @phone,
              sells_in_person = @pos, ships_orders = @ships, local_delivery = @delivery, is_pickup_point = @pickup
        WHERE id = @id`,
      {
        id: settings.default_location_id, name, addr: str(b.address, { name: "Dirección", max: 500 }), city: str(b.city, { name: "Ciudad", max: 100 }),
        state: str(b.state, { name: "Estado", max: 100 }), phone: str(b.phone, { name: "Teléfono", max: 50 }),
        pos: bool(b.sellsInPerson, true), ships: bool(b.shipsOrders, true), delivery: bool(b.localDelivery, false), pickup: bool(b.isPickupPoint, true),
      },
    );
    return markStep(db, req.auth.tenantId, "location");
  }),
);

onboardingRouter.post(
  "/template",
  tenantRoute(async (req, _res, db) => {
    const key = str(req.body?.templateKey, { name: "Plantilla", required: true, max: 40 });
    const t = await db.one("SELECT trade_name FROM dbo.tenants WHERE id = @id", { id: req.auth.tenantId });
    const applied = await applyTemplate(db, { tenantId: req.auth.tenantId, templateKey: key, businessName: t.trade_name, userId: req.auth.userId });
    return { ...(await markStep(db, req.auth.tenantId, "template")), applied };
  }),
);

onboardingRouter.post(
  "/product",
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    // Si ya cargó productos puede continuar sin crear otro.
    if (b.useExisting) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM dbo.products WHERE deleted_at IS NULL")).n;
      if (!n) throw bad("Aún no tienes productos: crea el primero para continuar.");
      return markStep(db, req.auth.tenantId, "product");
    }
    const product = await createProduct(db, req.auth.tenantId, req.auth.userId, {
      name: str(b.name, { name: "Nombre del producto", required: true, min: 2, max: 255 }),
      price: num(b.price, { name: "Precio", required: true, min: 0, max: 1e9 }),
      sku: str(b.sku, { name: "SKU", max: 64 }),
      barcode: str(b.barcode, { name: "Código de barras", max: 32 }),
      description: str(b.description, { name: "Descripción", max: 4000 }),
      taxCode: oneOf(b.taxCode, ["G", "R", "A", "E"], { name: "Alícuota", fallback: "G" }),
      trackInventory: bool(b.trackInventory, true),
      stock: num(b.stock, { name: "Existencia", min: 0, max: 1e7 }) ?? 0,
    });
    return { ...(await markStep(db, req.auth.tenantId, "product")), product };
  }),
);

onboardingRouter.post(
  "/payments",
  tenantRoute(async (req, _res, db) => {
    const methods = Array.isArray(req.body?.methods) ? req.body.methods : [];
    if (!methods.length) throw bad("Activa al menos un método de pago");
    let active = 0;
    for (const m of methods) {
      const id = String(m.id ?? "").toLowerCase();
      const enabled = bool(m.enabled, true);
      const details = typeof m.details === "object" && m.details ? m.details : {};
      // Solo se aceptan datos de cobro conocidos (se muestran al cliente en la tienda): nada de HTML libre.
      const clean = {};
      for (const k of ["bank", "phone", "rif", "holder", "email", "account", "instructions"]) {
        if (details[k] != null && String(details[k]).trim()) clean[k] = String(details[k]).trim().slice(0, 200);
      }
      await db.query("UPDATE dbo.payment_methods SET is_active = @a, account_details = @d WHERE id = @id", { a: enabled, d: JSON.stringify(clean), id });
      if (enabled) active += 1;
    }
    if (!active) throw bad("Activa al menos un método de pago");
    return markStep(db, req.auth.tenantId, "payments");
  }),
);

/** Último paso: solo se puede completar el tour cuando los demás pasos ya están hechos. */
onboardingRouter.post(
  "/tour/complete",
  tenantRoute(async (req, _res, db) => {
    const row = await db.one("SELECT onboarding FROM dbo.tenants WHERE id = @id", { id: req.auth.tenantId });
    const o = readOnboarding(row.onboarding);
    const missing = STEP_KEYS.filter((k) => k !== "tour" && !o.steps[k]);
    if (missing.length) throw new HttpError(409, "Termina los pasos anteriores antes del recorrido.", { code: "INVALID_STATE", details: { missing } });
    return markStep(db, req.auth.tenantId, "tour");
  }),
);

