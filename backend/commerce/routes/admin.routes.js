// Panel administrativo: resumen del negocio, clientes, tasas de cambio, configuración y equipo (cajeros).
import crypto from "node:crypto";
import { Router } from "express";
import { hashPassword, requirePermission } from "../auth.js";
import { HttpError, dec, withPlatform } from "../db.js";
import { EMAIL_RE, bad, bool, id, num, oneOf, parseJson, str, tenantRoute } from "../lib.js";
import { getSubscriptionState, limitOf } from "../services/subscription.js";
import { loadRatesSafe } from "../services/sales.js";

export const adminRouter = Router();

// ---- resumen ---------------------------------------------------------------------------------------------
adminRouter.get(
  "/dashboard",
  requirePermission("reports.read"),
  tenantRoute(async (req, _res, db) => {
    const days = num(req.query.days, { name: "days", min: 1, max: 90, int: true }) ?? 14;
    const sub = await getSubscriptionState(db, req.auth.tenantId);
    const totals = await db.one(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS revenue, COALESCE(AVG(total), 0) AS avg_ticket,
              SUM(CASE WHEN status NOT IN (N'completed', N'cancelled') THEN 1 ELSE 0 END) AS open_orders,
              SUM(CASE WHEN payment_status = N'pending_verification' THEN 1 ELSE 0 END) AS pending_payments
         FROM dbo.orders WHERE status <> N'cancelled' AND placed_at >= DATEADD(day, -@days, SYSDATETIMEOFFSET())`,
      { days },
    );
    const byDay = await db.query(
      `SELECT CAST(placed_at AS date) AS day, COUNT(*) AS orders, SUM(total) AS revenue FROM dbo.orders
        WHERE status <> N'cancelled' AND placed_at >= DATEADD(day, -@days, SYSDATETIMEOFFSET()) GROUP BY CAST(placed_at AS date) ORDER BY day`,
      { days },
    );
    const byChannel = await db.query(
      "SELECT channel, COUNT(*) AS orders, SUM(total) AS revenue FROM dbo.orders WHERE status <> N'cancelled' AND placed_at >= DATEADD(day, -@days, SYSDATETIMEOFFSET()) GROUP BY channel ORDER BY revenue DESC",
      { days },
    );
    const top = await db.query(
      `SELECT TOP 8 oi.product_name, SUM(oi.quantity) AS qty, SUM(oi.line_total) AS revenue FROM dbo.order_items oi JOIN dbo.orders o ON o.id = oi.order_id
        WHERE o.status <> N'cancelled' AND o.placed_at >= DATEADD(day, -@days, SYSDATETIMEOFFSET()) GROUP BY oi.product_name ORDER BY revenue DESC`,
      { days },
    );
    const low = await db.query("SELECT TOP 10 location, product, available, min_qty FROM dbo.v_inventory WHERE needs_reorder = 1 ORDER BY available");
    const unmatched = await db.one("SELECT COUNT(*) AS n FROM dbo.v_bank_unmatched_credits");
    const counts = await db.one(
      `SELECT (SELECT COUNT(*) FROM dbo.products WHERE deleted_at IS NULL) AS products, (SELECT COUNT(*) FROM dbo.locations WHERE is_active = 1) AS locations,
              (SELECT COUNT(*) FROM dbo.customers) AS customers`,
    );
    const rates = await loadRatesSafe(db, req.auth.tenantId, ["USD", "EUR"]);
    const n = (v) => Number(v ?? 0);
    return {
      days,
      totals: { orders: n(totals.orders), revenue: n(totals.revenue), avgTicket: n(totals.avg_ticket), openOrders: n(totals.open_orders), pendingPayments: n(totals.pending_payments) },
      byDay: byDay.map((d) => ({ day: d.day, orders: n(d.orders), revenue: n(d.revenue) })),
      byChannel: byChannel.map((c) => ({ channel: c.channel, orders: n(c.orders), revenue: n(c.revenue) })),
      topProducts: top.map((t) => ({ name: t.product_name, quantity: n(t.qty), revenue: n(t.revenue) })),
      lowStock: low.map((l) => ({ location: l.location, product: l.product, available: n(l.available), minQty: l.min_qty == null ? null : n(l.min_qty) })),
      unmatchedBankCredits: unmatched.n,
      counts: counts,
      rates,
      subscription: { status: sub.status, planName: sub.planName, daysLeft: sub.daysLeft, periodEnd: sub.periodEnd },
    };
  }),
);

// ---- clientes --------------------------------------------------------------------------------------------
const customerDto = (c) => ({
  id: c.id, documentType: c.document_type, documentNumber: c.document_number, name: c.name, email: c.email, phone: c.phone, fiscalAddress: c.fiscal_address,
  kind: c.customer_kind, paymentTermsDays: c.payment_terms_days, creditLimit: c.credit_limit == null ? null : Number(c.credit_limit), walletBalance: Number(c.wallet_balance), notes: c.notes, createdAt: c.created_at,
});

adminRouter.get(
  "/customers",
  requirePermission("customers.read"),
  tenantRoute(async (req, _res, db) => {
    const q = str(req.query.q, { name: "Búsqueda", max: 60 });
    const limit = num(req.query.limit, { name: "limit", min: 1, max: 200, int: true }) ?? 50;
    const offset = num(req.query.offset, { name: "offset", min: 0, int: true }) ?? 0;
    const where = "WHERE (@q IS NULL OR name LIKE N'%' + @q + N'%' OR document_number LIKE @q + N'%' OR phone LIKE N'%' + @q + N'%' OR email LIKE @q + N'%')";
    const rows = await db.query(`SELECT * FROM dbo.customers ${where} ORDER BY name OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, { q, limit, offset });
    const total = await db.one(`SELECT COUNT(*) AS n FROM dbo.customers ${where}`, { q });
    return { items: rows.map(customerDto), total: total.n, limit, offset };
  }),
);

const readCustomer = (b) => ({
  dt: b.documentNumber ? oneOf(String(b.documentType ?? "V").toUpperCase(), ["V", "E", "J", "G", "P", "C"], { name: "Tipo de documento", fallback: "V" }) : null,
  dn: str(b.documentNumber, { name: "Documento", max: 20, pattern: /^[0-9A-Za-z-]+$/ }),
  name: str(b.name, { name: "Nombre", required: true, min: 2, max: 255 }),
  email: str(b.email, { name: "Correo", max: 254 })?.toLowerCase() ?? null,
  phone: str(b.phone, { name: "Teléfono", max: 50 }), addr: str(b.fiscalAddress, { name: "Dirección fiscal", max: 500 }),
  kind: oneOf(b.kind, ["person", "company"], { name: "Tipo", fallback: "person" }),
  terms: num(b.paymentTermsDays, { name: "Plazo de pago", min: 0, max: 365, int: true }), limit: num(b.creditLimit, { name: "Límite de crédito", min: 0, max: 1e12 }),
  notes: str(b.notes, { name: "Notas", max: 2000 }),
});

adminRouter.post(
  "/customers",
  requirePermission("customers.write"),
  tenantRoute(async (req, res, db) => {
    const c = readCustomer(req.body ?? {});
    if (c.email && !EMAIL_RE.test(c.email)) throw bad("Correo: formato inválido");
    const cid = crypto.randomUUID();
    await db.query(
      `INSERT INTO dbo.customers (id, tenant_id, document_type, document_number, name, email, phone, fiscal_address, customer_kind, payment_terms_days, credit_limit, notes)
       VALUES (@id, @t, @dt, @dn, @name, @email, @phone, @addr, @kind, @terms, @limit, @notes)`,
      { id: cid, t: req.auth.tenantId, ...c },
    );
    res.status(201);
    return { id: cid };
  }),
);

adminRouter.put(
  "/customers/:id",
  requirePermission("customers.write"),
  tenantRoute(async (req, _res, db) => {
    const c = readCustomer(req.body ?? {});
    await db.query(
      `UPDATE dbo.customers SET document_type = @dt, document_number = @dn, name = @name, email = @email, phone = @phone, fiscal_address = @addr, customer_kind = @kind,
              payment_terms_days = @terms, credit_limit = @limit, notes = @notes WHERE id = @id`,
      { id: id(req.params.id), ...c },
    );
    return { ok: true };
  }),
);

// ---- tasas de cambio -------------------------------------------------------------------------------------
adminRouter.get(
  "/rates",
  tenantRoute(async (req, _res, db) => {
    const rows = await db.query(
      `SELECT TOP 40 id, tenant_id, source, base_currency, rate, value_date, effective_from FROM dbo.exchange_rates
        WHERE quote_currency = N'VES' ORDER BY effective_from DESC`,
    );
    const st = await db.one("SELECT rate_source, pricing_currency FROM dbo.tenant_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
    const current = await loadRatesSafe(db, req.auth.tenantId, ["USD", "EUR"]);
    return { source: st.rate_source, pricingCurrency: st.pricing_currency, current, history: rows.map((r) => ({ id: r.id, source: r.source, currency: r.base_currency, rate: Number(r.rate), valueDate: r.value_date, effectiveFrom: r.effective_from, custom: Boolean(r.tenant_id) })) };
  }),
);

/** Tasa propia del comercio (solo aplica si rate_source = 'custom'). */
adminRouter.post(
  "/rates/custom",
  requirePermission("settings.write"),
  tenantRoute(async (req, res, db) => {
    const currency = oneOf(req.body?.currency, ["USD", "EUR"], { name: "Moneda", required: true });
    const rate = num(req.body?.rate, { name: "Tasa", required: true, min: 0.0001, max: 1e9 });
    await db.query(
      `INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, created_by)
       VALUES (@t, N'custom', @c, N'VES', @r, CAST(SYSDATETIMEOFFSET() AS date), SYSDATETIMEOFFSET(), @u)`,
      { t: req.auth.tenantId, c: currency, r: dec(rate, 20, 8), u: req.auth.userId },
    );
    res.status(201);
    return { ok: true };
  }),
);

// ---- configuración ---------------------------------------------------------------------------------------
adminRouter.get(
  "/settings",
  requirePermission("settings.read"),
  tenantRoute(async (req, _res, db) => {
    const s = await db.one("SELECT * FROM dbo.tenant_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
    const f = await db.one("SELECT pos_mode, online_mode, provider_code, provider_environment, invoice_footer, is_withholding_agent FROM dbo.fiscal_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
    const t = await db.one("SELECT trade_name, legal_name, rif, fiscal_address, phone, email, business_type, timezone FROM dbo.tenants WHERE id = @t", { t: req.auth.tenantId });
    return {
      business: { name: t.trade_name, legalName: t.legal_name, rif: t.rif, fiscalAddress: t.fiscal_address, phone: t.phone, email: t.email, businessType: t.business_type, timezone: t.timezone },
      pricing: { pricingCurrency: s.pricing_currency, rateSource: s.rate_source, vesRoundingStep: Number(s.ves_rounding_step), pricesIncludeTax: Boolean(s.prices_include_tax), showVesPrices: Boolean(s.show_ves_prices) },
      taxes: { isSpecialTaxpayer: Boolean(s.is_special_taxpayer), igtfRate: Number(s.igtf_rate) },
      sales: { allowSalesWithoutStock: Boolean(s.allow_sales_without_stock), reservationMinutes: s.reservation_minutes, tablesEnabled: Boolean(s.tables_enabled), defaultLocationId: s.default_location_id },
      fiscal: { posMode: f.pos_mode, onlineMode: f.online_mode, providerCode: f.provider_code, providerEnvironment: f.provider_environment, invoiceFooter: f.invoice_footer, isWithholdingAgent: Boolean(f.is_withholding_agent) },
    };
  }),
);

adminRouter.put(
  "/settings",
  requirePermission("settings.write"),
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    await db.tx(async (tx) => {
      if (b.business) {
        await tx.query(
          `UPDATE dbo.tenants SET trade_name = COALESCE(@name, trade_name), legal_name = COALESCE(@legal, legal_name), rif = COALESCE(@rif, rif), fiscal_address = COALESCE(@addr, fiscal_address),
                  phone = COALESCE(@phone, phone) WHERE id = @t`,
          {
            t: req.auth.tenantId, name: str(b.business.name, { name: "Nombre", min: 2, max: 255 }), legal: str(b.business.legalName, { name: "Razón social", max: 255 }),
            rif: str(b.business.rif, { name: "RIF", max: 20, pattern: /^[VEJGPCvejgpc]-?\d{6,9}-?\d?$/, patternMessage: "RIF: usa el formato J-12345678-9" })?.toUpperCase() ?? null,
            addr: str(b.business.fiscalAddress, { name: "Dirección fiscal", max: 500 }), phone: str(b.business.phone, { name: "Teléfono", max: 50 }),
          },
        );
      }
      const p = b.pricing ?? {};
      const tx2 = b.taxes ?? {};
      const sl = b.sales ?? {};
      await tx.query(
        `UPDATE dbo.tenant_settings SET
           pricing_currency = COALESCE(@cur, pricing_currency), rate_source = COALESCE(@src, rate_source), ves_rounding_step = COALESCE(@step, ves_rounding_step),
           prices_include_tax = COALESCE(@inc, prices_include_tax), show_ves_prices = COALESCE(@ves, show_ves_prices), is_special_taxpayer = COALESCE(@spe, is_special_taxpayer),
           igtf_rate = COALESCE(@igtf, igtf_rate), allow_sales_without_stock = COALESCE(@nostock, allow_sales_without_stock), reservation_minutes = COALESCE(@resv, reservation_minutes)
         WHERE tenant_id = @t`,
        {
          t: req.auth.tenantId, cur: oneOf(p.pricingCurrency, ["USD", "EUR"], { name: "Moneda" }), src: oneOf(p.rateSource, ["BCV", "custom"], { name: "Fuente de la tasa" }),
          step: num(p.vesRoundingStep, { name: "Paso de redondeo", min: 0.01, max: 1000 }), inc: p.pricesIncludeTax === undefined ? null : bool(p.pricesIncludeTax), ves: p.showVesPrices === undefined ? null : bool(p.showVesPrices),
          spe: tx2.isSpecialTaxpayer === undefined ? null : bool(tx2.isSpecialTaxpayer), igtf: num(tx2.igtfRate, { name: "IGTF", min: 0, max: 100 }),
          nostock: sl.allowSalesWithoutStock === undefined ? null : bool(sl.allowSalesWithoutStock), resv: num(sl.reservationMinutes, { name: "Minutos de reserva", min: 5, max: 1440, int: true }),
        },
      );
      if (b.fiscal) {
        await tx.query(
          `UPDATE dbo.fiscal_settings SET pos_mode = COALESCE(@pos, pos_mode), online_mode = COALESCE(@online, online_mode), invoice_footer = CASE WHEN @hasFooter = 1 THEN @footer ELSE invoice_footer END,
                  is_withholding_agent = COALESCE(@wh, is_withholding_agent) WHERE tenant_id = @t`,
          {
            t: req.auth.tenantId, pos: oneOf(b.fiscal.posMode, ["none", "fiscal_printer", "digital", "preprinted"], { name: "Modo fiscal POS" }), online: oneOf(b.fiscal.onlineMode, ["none", "digital"], { name: "Modo fiscal online" }),
            hasFooter: b.fiscal.invoiceFooter !== undefined, footer: str(b.fiscal.invoiceFooter, { name: "Pie de factura", max: 1000 }), wh: b.fiscal.isWithholdingAgent === undefined ? null : bool(b.fiscal.isWithholdingAgent),
          },
        );
      }
    });
    return { ok: true };
  }),
);

// ---- métodos de pago -------------------------------------------------------------------------------------
adminRouter.get(
  "/payment-methods",
  tenantRoute(async (_req, _res, db) => ({
    items: (await db.query("SELECT * FROM dbo.payment_methods ORDER BY sort_index, name")).map((m) => ({
      id: m.id, name: m.name, type: m.method_type, currency: m.currency, verificationMode: m.verification_mode, igtfApplies: Boolean(m.igtf_applies), requiresReference: Boolean(m.requires_reference),
      availablePos: Boolean(m.available_pos), availableOnline: Boolean(m.available_online), isActive: Boolean(m.is_active), details: parseJson(m.account_details, {}),
    })),
  })),
);

adminRouter.put(
  "/payment-methods/:id",
  requirePermission("settings.write"),
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const clean = {};
    for (const k of ["bank", "phone", "rif", "holder", "email", "account", "instructions"]) if (b.details?.[k] != null && String(b.details[k]).trim()) clean[k] = String(b.details[k]).trim().slice(0, 200);
    await db.query(
      `UPDATE dbo.payment_methods SET name = COALESCE(@name, name), is_active = COALESCE(@active, is_active), available_pos = COALESCE(@pos, available_pos), available_online = COALESCE(@online, available_online),
              igtf_applies = COALESCE(@igtf, igtf_applies), account_details = CASE WHEN @hasDetails = 1 THEN @details ELSE account_details END WHERE id = @id`,
      {
        id: id(req.params.id), name: str(b.name, { name: "Nombre", min: 2, max: 100 }), active: b.isActive === undefined ? null : bool(b.isActive), pos: b.availablePos === undefined ? null : bool(b.availablePos),
        online: b.availableOnline === undefined ? null : bool(b.availableOnline), igtf: b.igtfApplies === undefined ? null : bool(b.igtfApplies), hasDetails: b.details !== undefined, details: JSON.stringify(clean),
      },
    );
    return { ok: true };
  }),
);

// ---- equipo (cajeros, vendedores, almacén) ---------------------------------------------------------------
adminRouter.get(
  "/team",
  requirePermission("team.read"),
  tenantRoute(async (_req, _res, db) => ({
    items: (
      await db.query(
        `SELECT m.id, m.is_owner, m.is_active, u.id AS user_id, u.full_name, u.email, u.username, u.last_login_at, COALESCE(r.code, N'staff') AS role, r.name AS role_name
           FROM dbo.tenant_members m JOIN dbo.users u ON u.id = m.user_id LEFT JOIN dbo.roles r ON r.id = m.role_id ORDER BY m.is_owner DESC, u.full_name`,
      )
    ).map((m) => ({ id: m.id, userId: m.user_id, fullName: m.full_name, email: m.email, username: m.username, role: m.role, roleName: m.role_name, isOwner: Boolean(m.is_owner), isActive: Boolean(m.is_active), lastLoginAt: m.last_login_at })),
    roles: (await db.query("SELECT id, code, name FROM dbo.roles WHERE is_active = 1 AND code <> N'owner' AND code <> N'staff' ORDER BY name")).map((r) => ({ id: r.id, code: r.code, name: r.name })),
  })),
);

adminRouter.post(
  "/team",
  requirePermission("team.write"),
  tenantRoute(async (req, res, db) => {
    const b = req.body ?? {};
    const sub = await getSubscriptionState(db, req.auth.tenantId);
    const members = (await db.one("SELECT COUNT(*) AS n FROM dbo.tenant_members WHERE is_active = 1")).n;
    if (members >= limitOf(sub.features, "staff")) throw new HttpError(403, `Tu plan permite ${sub.features.staff} usuarios. Actualiza tu plan para agregar más.`, { code: "FEATURE_NOT_IN_PLAN", details: { feature: "staff" } });
    const fullName = str(b.fullName, { name: "Nombre", required: true, min: 2, max: 120 });
    const username = str(b.username, { name: "Usuario", required: true, min: 3, max: 40, pattern: /^[a-z0-9._-]+$/i, patternMessage: "Usuario: letras, números, punto, guion" })?.toLowerCase();
    const password = str(b.password, { name: "Contraseña", required: true, min: 8, max: 100 });
    const role = await db.one("SELECT id, code FROM dbo.roles WHERE id = @id AND code <> N'owner'", { id: id(b.roleId, "roleId") });
    if (!role) throw bad("Rol inválido");
    const userId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    // La identidad (users) es global y no tiene RLS: se crea con la sesión de plataforma; la membresía, con la del comercio.
    const email = str(b.email, { name: "Correo", max: 254 })?.toLowerCase() ?? null;
    if (email && !EMAIL_RE.test(email)) throw bad("Correo: formato inválido");
    await withPlatform((pdb) =>
      pdb.tx(async (tx) => {
        if (await tx.one("SELECT 1 AS x FROM dbo.users WHERE username = @u OR (@e IS NOT NULL AND email = @e)", { u: username, e: email })) throw new HttpError(409, "Ya existe un usuario con ese nombre o correo.", { code: "DUPLICATE" });
        await tx.query("INSERT INTO dbo.users (id, email, username, full_name, password_hash) VALUES (@id, @e, @u, @n, @h)", { id: userId, e: email, u: username, n: fullName, h: await hashPassword(password) });
        await tx.query("INSERT INTO dbo.tenant_members (id, tenant_id, user_id, role_id, pos_pin_hash) VALUES (@m, @t, @u, @r, @pin)", {
          m: memberId, t: req.auth.tenantId, u: userId, r: role.id, pin: b.pin ? await hashPassword(String(b.pin)) : null,
        });
        for (const loc of Array.isArray(b.locationIds) ? b.locationIds : []) await tx.query("INSERT INTO dbo.member_locations (tenant_id, member_id, location_id) VALUES (@t, @m, @l)", { t: req.auth.tenantId, m: memberId, l: id(loc, "locationId") });
      }),
    );
    res.status(201);
    return { id: memberId, userId };
  }),
);

adminRouter.patch(
  "/team/:id",
  requirePermission("team.write"),
  tenantRoute(async (req, _res, db) => {
    const m = await db.one("SELECT id, is_owner FROM dbo.tenant_members WHERE id = @id", { id: id(req.params.id) });
    if (!m) throw new HttpError(404, "Miembro no encontrado", { code: "NOT_FOUND" });
    if (m.is_owner) throw new HttpError(422, "El dueño del comercio no se puede modificar.", { code: "BUSINESS_RULE" });
    await db.query("UPDATE dbo.tenant_members SET is_active = COALESCE(@active, is_active), role_id = COALESCE(@role, role_id) WHERE id = @id", {
      id: m.id, active: req.body?.isActive === undefined ? null : bool(req.body.isActive), role: req.body?.roleId ? id(req.body.roleId, "roleId") : null,
    });
    return { ok: true };
  }),
);

export { parseJson };
