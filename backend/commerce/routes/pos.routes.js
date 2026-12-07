// API de los POS (app de teléfono y app de escritorio). Requiere plan con `pos`.
//   bootstrap   → todo lo necesario para vender (catálogo, métodos de pago, tasas…) y trabajar sin conexión
//   sessions    → apertura/cierre de turno de caja (arqueo por método y moneda)
//   sales       → venta idempotente por clientRef (la cola offline reintenta sin duplicar)
//   returns     → devoluciones desde la caja (reingreso de stock + reembolso)
import crypto from "node:crypto";
import { Router } from "express";
import { requirePermission } from "../auth.js";
import { requireFeature } from "../guards.js";
import { HttpError, money } from "../db.js";
import { bad, bool, id, num, oneOf, str, tenantRoute } from "../lib.js";
import { mediaUrl } from "./catalog.routes.js";
import { createPosSale, loadRatesSafe, loadReceipt } from "../services/sales.js";

export const posRouter = Router();
posRouter.use(requireFeature("pos", "Tu plan no incluye el punto de venta. Actualiza tu plan para facturar desde caja."));
const canSell = requirePermission("pos.sell");
const canOpen = requirePermission("pos.open_close");

posRouter.get(
  "/bootstrap",
  canSell,
  tenantRoute(async (req, _res, db) => {
    const tenantId = req.auth.tenantId;
    const st = await db.one(
      `SELECT t.trade_name, t.legal_name, t.rif, t.fiscal_address, t.phone, s.pricing_currency, s.prices_include_tax, s.is_special_taxpayer, s.igtf_rate, s.show_ves_prices,
              s.ves_rounding_step, s.allow_sales_without_stock, s.default_location_id, f.pos_mode
         FROM dbo.tenants t JOIN dbo.tenant_settings s ON s.tenant_id = t.id LEFT JOIN dbo.fiscal_settings f ON f.tenant_id = t.id WHERE t.id = @t`,
      { t: tenantId },
    );
    const locations = (await db.query("SELECT id, name, code FROM dbo.locations WHERE is_active = 1 AND sells_in_person = 1 ORDER BY routing_priority, name")).map((l) => ({ id: l.id, name: l.name, code: l.code }));
    const locationId = req.query.locationId ? id(req.query.locationId, "locationId") : st.default_location_id ?? locations[0]?.id;
    const rates = await loadRatesSafe(db, tenantId, [st.pricing_currency, "USD", "EUR"].filter(Boolean));

    const registers = await db.query(
      `SELECT r.id, r.location_id, r.name, r.fiscal_printer_serial, s.id AS session_id, s.opened_at, s.opened_by
         FROM dbo.registers r LEFT JOIN dbo.register_sessions s ON s.register_id = r.id AND s.status = N'open' WHERE r.is_active = 1 ORDER BY r.name`,
    );
    const methods = await db.query("SELECT id, name, method_type, currency, igtf_applies, requires_reference, requires_proof, verification_mode, sort_index FROM dbo.payment_methods WHERE is_active = 1 AND available_pos = 1 ORDER BY sort_index");
    const products = await db.query(
      `SELECT v.id AS variant_id, p.id AS product_id, p.name, v.name AS variant_name, v.sku, v.barcode, v.price, p.unit, p.is_weighable, p.track_inventory, p.primary_category_id,
              COALESCE(tr.rate, 16) AS tax_rate, COALESCE(tr.is_exempt, 0) AS is_exempt,
              (SELECT TOP 1 m.storage_key FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = p.id ORDER BY pm.sort_index) AS image_key,
              COALESCE((SELECT il.available FROM dbo.inventory_levels il WHERE il.variant_id = v.id AND il.location_id = @loc), 0) AS available
         FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id LEFT JOIN dbo.tax_rates tr ON tr.id = p.tax_rate_id
        WHERE v.is_active = 1 AND p.status = N'active' AND p.deleted_at IS NULL ORDER BY p.name`,
      { loc: locationId ?? null },
    );
    const categories = await db.query("SELECT id, name, parent_id FROM dbo.categories WHERE is_visible = 1 ORDER BY sort_order, name");
    const customers = await db.query("SELECT TOP 200 id, document_type, document_number, name, phone, payment_terms_days FROM dbo.customers ORDER BY updated_at DESC");
    return {
      serverTime: new Date().toISOString(),
      tenant: {
        name: st.trade_name, legalName: st.legal_name, rif: st.rif, address: st.fiscal_address, phone: st.phone, pricingCurrency: st.pricing_currency, pricesIncludeTax: Boolean(st.prices_include_tax),
        isSpecialTaxpayer: Boolean(st.is_special_taxpayer), igtfRate: Number(st.igtf_rate), showVesPrices: Boolean(st.show_ves_prices), vesRoundingStep: Number(st.ves_rounding_step),
        allowSalesWithoutStock: Boolean(st.allow_sales_without_stock), fiscalMode: st.pos_mode ?? "none",
      },
      rates, locations, locationId,
      registers: registers.map((r) => ({ id: r.id, locationId: r.location_id, name: r.name, fiscalPrinterSerial: r.fiscal_printer_serial, openSession: r.session_id ? { id: r.session_id, openedAt: r.opened_at, openedBy: r.opened_by } : null })),
      paymentMethods: methods.map((m) => ({ id: m.id, name: m.name, type: m.method_type, currency: m.currency, igtfApplies: Boolean(m.igtf_applies), requiresReference: Boolean(m.requires_reference), requiresProof: Boolean(m.requires_proof), verificationMode: m.verification_mode })),
      categories: categories.map((c) => ({ id: c.id, name: c.name, parentId: c.parent_id })),
      products: products.map((p) => ({
        variantId: p.variant_id, productId: p.product_id, name: p.name, variantName: p.variant_name, sku: p.sku, barcode: p.barcode, price: Number(p.price), unit: p.unit,
        isWeighable: Boolean(p.is_weighable), trackInventory: Boolean(p.track_inventory), categoryId: p.primary_category_id, taxRate: Number(p.tax_rate), isExempt: Boolean(p.is_exempt),
        imageUrl: p.image_key ? mediaUrl(p.image_key) : null, available: Number(p.available),
      })),
      customers: customers.map((c) => ({ id: c.id, documentType: c.document_type, documentNumber: c.document_number, name: c.name, phone: c.phone, paymentTermsDays: c.payment_terms_days })),
    };
  }),
);

// ---- cajas y turnos ------------------------------------------------------------------------------------
posRouter.post(
  "/registers",
  canOpen,
  tenantRoute(async (req, res, db) => {
    const rid = crypto.randomUUID();
    const loc = req.body?.locationId ? id(req.body.locationId, "locationId") : (await db.one("SELECT default_location_id FROM dbo.tenant_settings WHERE tenant_id = @t", { t: req.auth.tenantId })).default_location_id;
    await db.query("INSERT INTO dbo.registers (id, tenant_id, location_id, name, fiscal_printer_serial, device_id) VALUES (@id, @t, @l, @name, @serial, @dev)", {
      id: rid, t: req.auth.tenantId, l: loc, name: str(req.body?.name, { name: "Nombre de la caja", required: true, min: 1, max: 100 }),
      serial: str(req.body?.fiscalPrinterSerial, { name: "Serial de la impresora fiscal", max: 50 }), dev: str(req.body?.deviceId, { name: "Dispositivo", max: 100 }),
    });
    res.status(201);
    return { id: rid };
  }),
);

posRouter.post(
  "/sessions/open",
  canOpen,
  tenantRoute(async (req, res, db) => {
    const registerId = id(req.body?.registerId, "registerId");
    const open = await db.one("SELECT id, opened_by FROM dbo.register_sessions WHERE register_id = @r AND status = N'open'", { r: registerId });
    if (open) {
      if (open.opened_by === req.auth.userId) return { id: open.id, resumed: true };
      throw new HttpError(409, "Esa caja ya tiene un turno abierto por otro usuario.", { code: "SESSION_OPEN" });
    }
    const sid = crypto.randomUUID();
    await db.tx(async (tx) => {
      await tx.query("INSERT INTO dbo.register_sessions (id, tenant_id, register_id, opened_by, notes) VALUES (@id, @t, @r, @u, @n)", { id: sid, t: req.auth.tenantId, r: registerId, u: req.auth.userId, n: str(req.body?.notes, { name: "Notas", max: 1000 }) });
      for (const a of Array.isArray(req.body?.openingAmounts) ? req.body.openingAmounts : []) {
        const pm = await tx.one("SELECT id, currency FROM dbo.payment_methods WHERE id = @id", { id: id(a.paymentMethodId, "paymentMethodId") });
        if (!pm) throw new HttpError(404, "Método de pago no encontrado", { code: "NOT_FOUND" });
        await tx.query("INSERT INTO dbo.register_session_counts (tenant_id, session_id, payment_method_id, currency, opening_amount) VALUES (@t, @s, @pm, @cur, @amt)", {
          t: req.auth.tenantId, s: sid, pm: pm.id, cur: pm.currency, amt: money(num(a.amount, { name: "Monto inicial", min: 0, max: 1e12, required: true })),
        });
      }
    });
    res.status(201);
    return { id: sid, resumed: false };
  }),
);

/** Resumen del turno (reporte X): ventas, impuestos, IGTF y esperado por método. */
const sessionSummary = async (db, sessionId) => {
  const s = await db.one(
    `SELECT s.id, s.status, s.opened_at, s.closed_at, s.opened_by, r.name AS register, l.name AS location FROM dbo.register_sessions s
       JOIN dbo.registers r ON r.id = s.register_id JOIN dbo.locations l ON l.id = r.location_id WHERE s.id = @id`,
    { id: sessionId },
  );
  if (!s) throw new HttpError(404, "Turno no encontrado", { code: "NOT_FOUND" });
  const sales = await db.one(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(tax_total), 0) AS tax, COALESCE(SUM(total_ves), 0) AS total_ves
       FROM dbo.orders WHERE register_session_id = @id AND status <> N'cancelled'`,
    { id: sessionId },
  );
  const byMethod = await db.query(
    `SELECT pm.id AS payment_method_id, pm.name, pm.method_type, pm.currency,
            COALESCE(c.opening_amount, 0) AS opening,
            COALESCE(SUM(CASE WHEN p.kind = N'payment' THEN p.amount - p.change_amount ELSE 0 END), 0) AS received,
            COALESCE(SUM(CASE WHEN p.kind = N'refund' THEN p.amount ELSE 0 END), 0) AS refunded,
            COALESCE(SUM(p.igtf_amount), 0) AS igtf, c.counted_amount
       FROM dbo.payment_methods pm
       LEFT JOIN dbo.payments p ON p.payment_method_id = pm.id AND p.register_session_id = @id AND p.status = N'confirmed'
       LEFT JOIN dbo.register_session_counts c ON c.payment_method_id = pm.id AND c.session_id = @id
      GROUP BY pm.id, pm.name, pm.method_type, pm.currency, c.opening_amount, c.counted_amount, pm.sort_index
     HAVING COUNT(p.id) > 0 OR c.opening_amount IS NOT NULL ORDER BY pm.sort_index`,
    { id: sessionId },
  );
  const moves = await db.query("SELECT currency, direction, SUM(amount) AS amount FROM dbo.cash_movements WHERE session_id = @id GROUP BY currency, direction", { id: sessionId });
  return {
    session: { id: s.id, status: s.status, openedAt: s.opened_at, closedAt: s.closed_at, register: s.register, location: s.location },
    sales: { count: sales.n, total: Number(sales.total), tax: Number(sales.tax), totalVes: Number(sales.total_ves) },
    methods: byMethod.map((m) => {
      const cash = m.method_type === "cash" ? moves.filter((x) => x.currency === m.currency).reduce((a, x) => a + (x.direction === "in" ? 1 : -1) * Number(x.amount), 0) : 0;
      const expected = Number(m.opening) + Number(m.received) - Number(m.refunded) + cash;
      return { paymentMethodId: m.payment_method_id, name: m.name, type: m.method_type, currency: m.currency, opening: Number(m.opening), received: Number(m.received), refunded: Number(m.refunded), cashMovements: cash, igtf: Number(m.igtf), expected, counted: m.counted_amount == null ? null : Number(m.counted_amount), difference: m.counted_amount == null ? null : Number(m.counted_amount) - expected };
    }),
  };
};

posRouter.get("/sessions/:id/summary", canSell, tenantRoute(async (req, _res, db) => sessionSummary(db, id(req.params.id))));

posRouter.post(
  "/sessions/:id/cash-movements",
  canOpen,
  tenantRoute(async (req, res, db) => {
    await db.query("INSERT INTO dbo.cash_movements (tenant_id, session_id, direction, currency, amount, reason, created_by) VALUES (@t, @s, @d, @c, @a, @r, @u)", {
      t: req.auth.tenantId, s: id(req.params.id), d: oneOf(req.body?.direction, ["in", "out"], { name: "Dirección", required: true }), c: oneOf(req.body?.currency, ["VES", "USD", "EUR"], { name: "Moneda", required: true }),
      a: money(num(req.body?.amount, { name: "Monto", required: true, min: 0.01, max: 1e12 })), r: str(req.body?.reason, { name: "Motivo", required: true, min: 3, max: 255 }), u: req.auth.userId,
    });
    res.status(201);
    return { ok: true };
  }),
);

/** Cierre de turno: guarda lo esperado y lo contado por método (arqueo) y marca el turno cerrado. */
posRouter.post(
  "/sessions/:id/close",
  canOpen,
  tenantRoute(async (req, _res, db) => {
    const sid = id(req.params.id);
    const before = await sessionSummary(db, sid);
    if (before.session.status !== "open") throw new HttpError(409, "El turno ya está cerrado.", { code: "INVALID_STATE" });
    const counts = new Map((Array.isArray(req.body?.counts) ? req.body.counts : []).map((c) => [String(c.paymentMethodId).toLowerCase(), num(c.countedAmount, { name: "Monto contado", min: 0, max: 1e12 })]));
    await db.tx(async (tx) => {
      for (const m of before.methods) {
        const counted = counts.get(m.paymentMethodId) ?? null;
        await tx.query(
          `IF EXISTS (SELECT 1 FROM dbo.register_session_counts WHERE session_id = @s AND payment_method_id = @pm)
             UPDATE dbo.register_session_counts SET expected_amount = @e, counted_amount = @c WHERE session_id = @s AND payment_method_id = @pm
           ELSE INSERT INTO dbo.register_session_counts (tenant_id, session_id, payment_method_id, currency, expected_amount, counted_amount) VALUES (@t, @s, @pm, @cur, @e, @c)`,
          { s: sid, pm: m.paymentMethodId, e: money(m.expected), c: money(counted), t: req.auth.tenantId, cur: m.currency },
        );
      }
      await tx.query("UPDATE dbo.register_sessions SET status = N'closed', closed_at = SYSDATETIMEOFFSET(), closed_by = @u, notes = COALESCE(@n, notes) WHERE id = @s", { u: req.auth.userId, s: sid, n: str(req.body?.notes, { name: "Notas", max: 1000 }) });
    });
    return sessionSummary(db, sid);
  }),
);

// ---- ventas --------------------------------------------------------------------------------------------
posRouter.post(
  "/sales",
  canSell,
  tenantRoute(async (req, res, db) => {
    const out = await createPosSale(db, { tenantId: req.auth.tenantId, userId: req.auth.userId }, req.body ?? {});
    res.status(out.duplicate ? 200 : 201);
    return out;
  }),
);

posRouter.get(
  "/sales",
  canSell,
  tenantRoute(async (req, _res, db) => {
    const sessionId = req.query.sessionId ? id(req.query.sessionId, "sessionId") : null;
    const rows = await db.query(
      `SELECT TOP 100 id, number, status, payment_status, total, total_ves, currency, customer_name, placed_at, client_ref
         FROM dbo.orders WHERE channel = N'pos' AND (@s IS NULL OR register_session_id = @s) ORDER BY placed_at DESC`,
      { s: sessionId },
    );
    return { items: rows.map((o) => ({ id: o.id, number: Number(o.number), status: o.status, paymentStatus: o.payment_status, total: Number(o.total), totalVes: Number(o.total_ves), currency: o.currency, customerName: o.customer_name, placedAt: o.placed_at, clientRef: o.client_ref })) };
  }),
);

posRouter.get(
  "/sales/:id",
  canSell,
  tenantRoute(async (req, _res, db) => {
    const r = await loadReceipt(db, id(req.params.id));
    if (!r) throw new HttpError(404, "Venta no encontrada", { code: "NOT_FOUND" });
    return r;
  }),
);

// ---- devoluciones ----------------------------------------------------------------------------------------
posRouter.post(
  "/returns",
  requirePermission("pos.refund"),
  tenantRoute(async (req, res, db) => {
    const b = req.body ?? {};
    const orderId = id(b.orderId, "orderId");
    const lines = Array.isArray(b.lines) ? b.lines : [];
    if (!lines.length) throw bad("Selecciona al menos un producto a devolver");
    const method = oneOf(b.refundMethod, ["original", "store_credit", "cash", "exchange", "none"], { name: "Forma de reembolso", fallback: "original" });
    const rid = crypto.randomUUID();
    let total;
    await db.tx(async (tx) => {
      const seq = await tx.proc("dbo.usp_next_document_number", { tenant: req.auth.tenantId, type: "return", series: "A" }, { n: "bigint" });
      const loc = b.locationId ? id(b.locationId, "locationId") : (await tx.one("SELECT location_id FROM dbo.orders WHERE id = @o", { o: orderId }))?.location_id;
      await tx.query(
        `INSERT INTO dbo.returns (id, tenant_id, order_id, number, channel, received_at_location_id, status, refund_method, reason_note, created_by)
         VALUES (@id, @t, @o, @num, N'pos', @loc, N'open', @m, @note, @u)`,
        { id: rid, t: req.auth.tenantId, o: orderId, num: `DEV-${String(seq.n).padStart(5, "0")}`, loc, m: method, note: str(b.note, { name: "Nota", max: 255 }), u: req.auth.userId },
      );
      for (const l of lines) {
        await tx.query(
          `INSERT INTO dbo.return_lines (tenant_id, return_id, order_item_id, quantity, reason, condition, restock) VALUES (@t, @r, @oi, @q, @reason, @cond, @restock)`,
          {
            t: req.auth.tenantId, r: rid, oi: id(l.orderItemId, "orderItemId"), q: num(l.quantity, { name: "Cantidad", required: true, min: 0.001, max: 100000 }),
            reason: oneOf(l.reason, ["size", "defective", "not_as_described", "changed_mind", "wrong_item", "other"], { name: "Motivo", fallback: "other" }),
            cond: oneOf(l.condition, ["resellable", "damaged", "quality_control"], { name: "Condición", fallback: "resellable" }), restock: bool(l.restock, true),
          },
        );
      }
      total = (await tx.proc("dbo.usp_process_return", { return: rid, actor: req.auth.userId }, { total: "decimal(20,4)" })).total;
    });
    res.status(201);
    return { id: rid, refunded: Number(total) };
  }),
);

// ---- clientes (búsqueda rápida desde la caja) -------------------------------------------------------------
posRouter.get(
  "/customers",
  canSell,
  tenantRoute(async (req, _res, db) => {
    const q = str(req.query.q, { name: "Búsqueda", required: true, min: 2, max: 60 });
    const rows = await db.query(
      `SELECT TOP 20 id, document_type, document_number, name, phone, payment_terms_days FROM dbo.customers
        WHERE name LIKE N'%' + @q + N'%' OR document_number LIKE @q + N'%' OR phone LIKE N'%' + @q ORDER BY name`,
      { q },
    );
    return { items: rows.map((c) => ({ id: c.id, documentType: c.document_type, documentNumber: c.document_number, name: c.name, phone: c.phone, paymentTermsDays: c.payment_terms_days })) };
  }),
);
