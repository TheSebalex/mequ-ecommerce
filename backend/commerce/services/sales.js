// Venta del POS (móvil y escritorio). El servidor RECALCULA todo: precios, impuestos, tasa, IGTF y vuelto salen de
// la base y de @ecom/pos-core; lo que mande el dispositivo solo indica QUÉ se vendió y CÓMO se pagó. La venta es
// idempotente por `clientRef` (UUID del dispositivo): reintentos y sincronización offline nunca duplican.
import crypto from "node:crypto";
import { orderTotals, rateOf, settle, totalVes } from "@ecom/pos-core/pricing";
import { HttpError, dec, dto, money } from "../db.js";
import { bad, id, num, str } from "../lib.js";
import { createInvoiceForOrder } from "./fiscal.js";

const DOC_TYPES = ["V", "E", "J", "G", "P", "C"];

/** Tasas vigentes del comercio para las monedas pedidas (Bs por unidad). Falla si falta alguna. */
export const loadRates = async (db, tenantId, currencies, at = null) => {
  const rates = { VES: 1 };
  for (const cur of [...new Set(currencies)].filter((c) => c !== "VES")) {
    const row = await db.one("SELECT dbo.fn_exchange_rate(@t, @c, COALESCE(@at, SYSDATETIMEOFFSET())) AS rate", { t: tenantId, c: cur, at: at ? dto(new Date(at)) : dto(null) });
    if (!row?.rate) throw new HttpError(422, `No hay tasa de cambio vigente para ${cur}. Pide al administrador que la cargue.`, { code: "NO_RATE" });
    rates[cur] = Number(row.rate);
  }
  return rates;
};

/** Igual que loadRates pero omite las monedas sin tasa (pantallas informativas: panel, tienda, bootstrap del POS). */
export const loadRatesSafe = async (db, tenantId, currencies) => {
  const rates = { VES: 1 };
  for (const cur of [...new Set(currencies)].filter((c) => c !== "VES")) {
    const row = await db.one("SELECT dbo.fn_exchange_rate(@t, @c, SYSDATETIMEOFFSET()) AS rate", { t: tenantId, c: cur });
    if (row?.rate) rates[cur] = Number(row.rate);
  }
  return rates;
};

/** Cliente de la venta: lo busca por documento o lo crea. Devuelve { id, name, document, phone, paymentTerms } o null. */
const resolveCustomer = async (tx, tenantId, c) => {
  if (!c) return null;
  if (c.id) {
    const row = await tx.one("SELECT id, name, document_type, document_number, phone, payment_terms_days FROM dbo.customers WHERE id = @id", { id: id(c.id, "customer.id") });
    if (!row) throw new HttpError(404, "Cliente no encontrado", { code: "NOT_FOUND" });
    return row;
  }
  const docNumber = str(c.documentNumber, { name: "Cédula/RIF del cliente", max: 20, pattern: /^[0-9A-Za-z-]+$/ });
  const name = str(c.name, { name: "Nombre del cliente", max: 255 });
  if (!docNumber && !name) return null;
  const docType = docNumber ? (DOC_TYPES.includes(String(c.documentType).toUpperCase()) ? String(c.documentType).toUpperCase() : "V") : null;
  if (docNumber) {
    const found = await tx.one("SELECT id, name, document_type, document_number, phone, payment_terms_days FROM dbo.customers WHERE document_type = @dt AND document_number = @dn", { dt: docType, dn: docNumber });
    if (found) return found;
  }
  const cid = crypto.randomUUID();
  await tx.query(
    `INSERT INTO dbo.customers (id, tenant_id, document_type, document_number, name, phone, email, fiscal_address)
     VALUES (@id, @t, @dt, @dn, @name, @phone, @email, @addr)`,
    { id: cid, t: tenantId, dt: docType, dn: docNumber, name: name || "Cliente", phone: str(c.phone, { name: "Teléfono", max: 50 }), email: str(c.email, { name: "Correo", max: 254 })?.toLowerCase() ?? null, addr: str(c.address, { name: "Dirección", max: 500 }) },
  );
  return { id: cid, name: name || "Cliente", document_type: docType, document_number: docNumber, phone: c.phone ?? null, payment_terms_days: null };
};

/** Arma la respuesta/recibo de una venta ya guardada (sirve para la venta nueva, el reintento y la reimpresión). */
export const loadReceipt = async (db, orderId) => {
  const o = await db.one(
    `SELECT o.*, l.name AS location_name, t.trade_name, t.legal_name, t.rif, t.fiscal_address, t.phone AS tenant_phone
       FROM dbo.orders o LEFT JOIN dbo.locations l ON l.id = o.location_id JOIN dbo.tenants t ON t.id = o.tenant_id WHERE o.id = @id`,
    { id: orderId },
  );
  if (!o) return null;
  const items = await db.query("SELECT product_name, variant_name, sku, quantity, unit_price, discount_amount, tax_rate, tax_amount, line_total FROM dbo.order_items WHERE order_id = @id ORDER BY id", { id: orderId });
  const payments = await db.query(
    `SELECT pm.name AS method, p.kind, p.currency, p.amount, p.exchange_rate, p.amount_ves, p.amount_order_currency, p.change_amount, p.change_currency, p.igtf_rate, p.igtf_amount, p.igtf_amount_ves, p.reference
       FROM dbo.payments p JOIN dbo.payment_methods pm ON pm.id = p.payment_method_id WHERE p.order_id = @id ORDER BY p.created_at`,
    { id: orderId },
  );
  const doc = await db.one("SELECT id, series, document_number, control_number, status, issuing_mode FROM dbo.fiscal_documents WHERE order_id = @id AND document_type = N'invoice'", { id: orderId });
  const n = (v) => (v == null ? null : Number(v));
  return {
    id: o.id, number: Number(o.number), clientRef: o.client_ref, status: o.status, paymentStatus: o.payment_status, fulfillmentStatus: o.fulfillment_status,
    placedAt: o.placed_at, currency: o.currency, exchangeRate: n(o.exchange_rate), subtotal: n(o.subtotal), discountTotal: n(o.discount_total), taxTotal: n(o.tax_total),
    total: n(o.total), totalVes: n(o.total_ves), customer: { name: o.customer_name, document: o.customer_document, phone: o.customer_phone },
    business: { name: o.trade_name, legalName: o.legal_name, rif: o.rif, address: o.fiscal_address, phone: o.tenant_phone, location: o.location_name },
    items: items.map((i) => ({ name: [i.product_name, i.variant_name].filter(Boolean).join(" "), sku: i.sku, quantity: n(i.quantity), unitPrice: n(i.unit_price), discount: n(i.discount_amount), taxRate: n(i.tax_rate), taxAmount: n(i.tax_amount), total: n(i.line_total) })),
    payments: payments.map((p) => ({ method: p.method, kind: p.kind, currency: p.currency, amount: n(p.amount), exchangeRate: n(p.exchange_rate), amountVes: n(p.amount_ves), appliedToOrder: n(p.amount_order_currency), change: n(p.change_amount), igtf: n(p.igtf_amount), igtfVes: n(p.igtf_amount_ves), reference: p.reference })),
    igtfVes: payments.reduce((s, p) => s + Number(p.igtf_amount_ves ?? 0), 0),
    invoice: doc ? { id: doc.id, series: doc.series, number: doc.document_number, control: doc.control_number, status: doc.status, mode: doc.issuing_mode } : null,
  };
};

/**
 * Registra una venta. `db` debe ser una conexión de comercio (withTenant). Todo ocurre en una transacción:
 * pedido → líneas → pagos → enrutamiento → despacho en el acto → documento fiscal.
 * @returns {{receipt:object, duplicate:boolean}}
 */
export const createPosSale = async (db, { tenantId, userId }, body) => {
  const clientRef = str(body.clientRef, { name: "clientRef", required: true, max: 100 });
  const existing = await db.one("SELECT id FROM dbo.orders WHERE client_ref = @r", { r: clientRef });
  if (existing) return { receipt: await loadReceipt(db, existing.id), duplicate: true };

  const items = Array.isArray(body.items) ? body.items : [];
  const payInput = Array.isArray(body.payments) ? body.payments : [];
  if (!items.length) throw bad("La venta no tiene productos.");
  if (items.length > 200) throw bad("Demasiadas líneas en una venta.");
  const offline = Boolean(body.offlineCreatedAt);
  const placedAt = offline ? new Date(body.offlineCreatedAt) : new Date();
  if (offline && Number.isNaN(placedAt.getTime())) throw bad("offlineCreatedAt: fecha inválida");
  if (placedAt.getTime() > Date.now() + 5 * 60 * 1000) throw bad("offlineCreatedAt: la fecha está en el futuro.");

  return db.tx(async (tx) => {
    // ---- sesión de caja y sede
    const sessionId = id(body.sessionId, "sessionId");
    const session = await tx.one(
      `SELECT s.id, s.status, s.opened_at, s.closed_at, r.location_id, r.id AS register_id FROM dbo.register_sessions s JOIN dbo.registers r ON r.id = s.register_id WHERE s.id = @id`,
      { id: sessionId },
    );
    if (!session) throw new HttpError(404, "Turno de caja no encontrado", { code: "NOT_FOUND" });
    if (session.status !== "open" && !offline) throw new HttpError(409, "El turno de caja está cerrado. Abre un turno para vender.", { code: "SESSION_CLOSED" });
    const locationId = session.location_id;

    // ---- configuración, tasas y variantes (precios del servidor)
    const st = await tx.one(
      "SELECT pricing_currency, prices_include_tax, is_special_taxpayer, igtf_rate, allow_sales_without_stock, ves_rounding_step FROM dbo.tenant_settings WHERE tenant_id = @t",
      { t: tenantId },
    );
    const methodIds = [...new Set(payInput.map((p) => id(p.paymentMethodId, "paymentMethodId")))];
    const methods = methodIds.length
      ? await tx.query("SELECT id, name, currency, igtf_applies, requires_reference, available_pos, is_active, method_type FROM dbo.payment_methods WHERE id IN (SELECT value FROM OPENJSON(@ids))", { ids: JSON.stringify(methodIds) })
      : [];
    const methodById = new Map(methods.map((m) => [m.id, m]));
    const currencies = [st.pricing_currency, ...methods.map((m) => m.currency)];
    const rates = await loadRates(tx, tenantId, currencies, offline ? placedAt : null);

    const variantIds = [...new Set(items.map((i) => id(i.variantId, "variantId")))];
    const variants = await tx.query(
      `SELECT v.id, v.price, v.sku, v.name AS variant_name, p.id AS product_id, p.name AS product_name, p.track_inventory, p.is_weighable, p.status, p.deleted_at,
              p.tax_rate_id, COALESCE(tr.rate, 16) AS tax_rate, COALESCE(tr.is_exempt, 0) AS is_exempt
         FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id LEFT JOIN dbo.tax_rates tr ON tr.id = p.tax_rate_id
        WHERE v.id IN (SELECT value FROM OPENJSON(@ids)) AND v.is_active = 1`,
      { ids: JSON.stringify(variantIds) },
    );
    const vById = new Map(variants.map((v) => [v.id, v]));
    const lines = items.map((i, idx) => {
      const v = vById.get(id(i.variantId, "variantId"));
      if (!v || v.deleted_at || v.status !== "active") throw new HttpError(422, `El producto de la línea ${idx + 1} ya no está disponible.`, { code: "BUSINESS_RULE" });
      const qty = num(i.quantity, { name: `Cantidad (línea ${idx + 1})`, required: true, min: 0.001, max: 100000 });
      if (!v.is_weighable && !Number.isInteger(qty)) throw bad(`La línea ${idx + 1} no admite cantidades fraccionadas.`);
      const gross = v.price * qty;
      const discount = Math.min(Math.max(num(i.discount, { name: "Descuento", min: 0, max: 1e9 }) ?? 0, 0), gross);
      return { variantId: v.id, v, quantity: qty, unitPrice: Number(v.price), discount, taxRate: Number(v.tax_rate), isExempt: Boolean(v.is_exempt), notes: str(i.notes, { name: "Nota", max: 255 }) };
    });
    const totals = orderTotals(lines, { pricesIncludeTax: Boolean(st.prices_include_tax) });

    // ---- existencias (las ventas hechas sin conexión ya ocurrieron: no se rechazan por stock)
    if (!st.allow_sales_without_stock && !offline) {
      const need = new Map();
      for (const l of lines) if (l.v.track_inventory) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.quantity);
      if (need.size) {
        const avail = await tx.query("SELECT variant_id, available FROM dbo.inventory_levels WHERE location_id = @l AND variant_id IN (SELECT value FROM OPENJSON(@ids))", { l: locationId, ids: JSON.stringify([...need.keys()]) });
        const have = new Map(avail.map((a) => [a.variant_id, Number(a.available)]));
        const short = [...need].filter(([vid, q]) => (have.get(vid) ?? 0) < q).map(([vid, q]) => `${vById.get(vid).product_name} (hay ${have.get(vid) ?? 0}, pide ${q})`);
        if (short.length) throw new HttpError(422, `Sin existencia suficiente: ${short.join("; ")}`, { code: "NO_STOCK", details: { items: short } });
      }
    }

    // ---- cobro
    const payments = payInput.map((p, idx) => {
      const m = methodById.get(String(p.paymentMethodId).toLowerCase());
      if (!m || !m.is_active || !m.available_pos) throw new HttpError(422, `El método de pago de la línea ${idx + 1} no está disponible en el POS.`, { code: "BUSINESS_RULE" });
      const amount = num(p.amount, { name: `Monto (pago ${idx + 1})`, required: true, min: 0.01, max: 1e12 });
      const reference = str(p.reference, { name: "Referencia", max: 100 });
      if (m.requires_reference && !reference) throw bad(`${m.name}: la referencia es obligatoria.`);
      return { method: m, currency: m.currency, amount, igtfApplies: Boolean(m.igtf_applies), reference, payerBankCode: str(p.payerBankCode, { name: "Banco", max: 4 }), payerPhone: str(p.payerPhone, { name: "Teléfono", max: 20 }), payerDocument: str(p.payerDocument, { name: "Documento", max: 20 }) };
    });
    const sale = settle({ total: totals.total, payments, orderCurrency: st.pricing_currency, rates, isSpecialTaxpayer: Boolean(st.is_special_taxpayer), igtfRate: Number(st.igtf_rate) });

    const customer = await resolveCustomer(tx, tenantId, body.customer);
    let dueAt = null;
    if (sale.status !== "paid") {
      // Venta a crédito (B2B): solo clientes con plazo de pago acordado.
      if (!(customer && customer.payment_terms_days > 0 && body.allowCredit)) {
        throw new HttpError(422, sale.paid > 0 ? `El pago no cubre el total: faltan ${sale.remaining.toFixed(2)} ${st.pricing_currency}.` : "Falta registrar el pago.", { code: "UNDERPAID", details: { remaining: sale.remaining } });
      }
      dueAt = new Date(placedAt.getTime() + customer.payment_terms_days * 24 * 3600 * 1000);
    }

    // ---- pedido y líneas
    const orderId = crypto.randomUUID();
    const rate = rateOf(rates, st.pricing_currency);
    await tx.query(
      `INSERT INTO dbo.orders (id, tenant_id, channel, location_id, register_session_id, origin_device_id, offline_created_at, customer_id, customer_name, customer_document,
                               customer_phone, created_by, status, fulfillment_type, currency, exchange_rate, subtotal, discount_total, tax_total, total, total_ves, payment_due_at,
                               notes, client_ref, placed_at)
       VALUES (@id, @t, N'pos', @loc, @ses, @dev, @off, @cid, @cname, @cdoc, @cphone, @u, N'confirmed', N'in_store', @cur, @rate, @sub, @disc, @tax, @total, @totalVes, @due,
               @notes, @ref, @placed)`,
      {
        id: orderId, t: tenantId, loc: locationId, ses: sessionId, dev: str(body.deviceId, { name: "deviceId", max: 100 }), off: offline ? dto(placedAt) : dto(null),
        cid: customer?.id ?? null, cname: customer?.name ?? str(body.customer?.name, { name: "Cliente", max: 255 }) ?? "Consumidor final",
        cdoc: customer?.document_number ? `${customer.document_type}-${customer.document_number}` : null, cphone: customer?.phone ?? null, u: userId, cur: st.pricing_currency,
        rate: dec(rate, 20, 8), sub: money(totals.subtotal), disc: money(totals.discount_total), tax: money(totals.tax_total), total: money(totals.total),
        totalVes: dec(totalVes(totals.total, st.pricing_currency, rates), 20, 2), due: dueAt ? dto(dueAt) : dto(null), notes: str(body.notes, { name: "Notas", max: 2000 }),
        ref: clientRef, placed: dto(placedAt),
      },
    );
    for (const l of totals.lines) {
      await tx.query(
        `INSERT INTO dbo.order_items (id, tenant_id, order_id, variant_id, product_name, variant_name, sku, quantity, unit_price, discount_amount, tax_rate_id, tax_rate, tax_amount, line_total, notes)
         VALUES (@id, @t, @o, @v, @pn, @vn, @sku, @q, @up, @disc, @trid, @tr, @tax, @total, @notes)`,
        {
          id: crypto.randomUUID(), t: tenantId, o: orderId, v: l.variantId, pn: l.v.product_name, vn: l.v.variant_name, sku: l.v.sku, q: l.quantity, up: money(l.unitPrice),
          disc: money(l.discount), trid: l.v.tax_rate_id ?? null, tr: l.isExempt ? 0 : l.taxRate, tax: money(l.tax), total: money(l.total), notes: l.notes,
        },
      );
    }
    // created_at se separa 1 ms por pago: el recibo y el arqueo conservan el orden en que se cobró.
    for (const [idx, p] of sale.payments.entries()) {
      await tx.query(
        `INSERT INTO dbo.payments (id, tenant_id, order_id, payment_method_id, register_session_id, currency, amount, exchange_rate, amount_ves, amount_order_currency,
                                   igtf_rate, igtf_amount, igtf_amount_ves, change_amount, change_currency, reference, payer_bank_code, payer_phone, payer_document,
                                   status, verification_source, verified_by, verified_at, created_at)
         VALUES (@id, @t, @o, @pm, @ses, @cur, @amount, @rate, @ves, @applied, @igtfRate, @igtf, @igtfVes, @change, @changeCur, @ref, @bank, @phone, @doc,
                 N'confirmed', N'manual', @u, SYSDATETIMEOFFSET(), @placed)`,
        {
          id: crypto.randomUUID(), t: tenantId, o: orderId, pm: p.method.id, ses: sessionId, cur: p.currency, amount: money(p.amount), rate: dec(p.exchangeRate, 20, 8), ves: dec(p.amountVes, 20, 2),
          applied: money(p.amountOrderCurrency), igtfRate: dec(p.igtfRate, 6, 3), igtf: money(p.igtfAmount), igtfVes: dec(p.igtfAmountVes, 20, 2), change: money(p.changeAmount),
          changeCur: p.changeAmount > 0 ? p.currency : null, ref: p.reference, bank: p.payerBankCode, phone: p.payerPhone, doc: p.payerDocument, u: userId, placed: dto(new Date(placedAt.getTime() + idx)),
        },
      );
    }

    // ---- enrutamiento, estado de pago y despacho en el acto
    const routed = await tx.proc("dbo.usp_route_order", { order: orderId }, { n_fo: "int" });
    await tx.proc("dbo.usp_refresh_order_payment", { order: orderId }, { new_status: "nvarchar(20)" });
    const open = await tx.query("SELECT id FROM dbo.fulfillment_orders WHERE order_id = @o AND status = N'open'", { o: orderId });
    for (const fo of open) await tx.proc("dbo.usp_fulfill", { fo: fo.id, actor: userId }, { fulfillment_id: "uniqueidentifier" });

    // ---- factura fiscal (si el comercio factura en el POS)
    const invoice = body.invoice === false ? null : await createInvoiceForOrder(tx, { tenantId, orderId, userId, controlNumber: str(body.fiscalControlNumber, { name: "Nº de control", max: 40 }) });

    const receipt = await loadReceipt(tx, orderId);
    return { receipt: { ...receipt, change: sale.change, invoice: receipt.invoice ?? invoice }, duplicate: false, fulfillmentOrders: routed.n_fo };
  });
};

