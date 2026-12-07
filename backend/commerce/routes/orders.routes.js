// Pedidos de todos los canales (tienda, POS, WhatsApp, B2B): consulta, estados, confirmación de pagos y despacho.
import { Router } from "express";
import { requirePermission } from "../auth.js";
import { HttpError } from "../db.js";
import { bad, id, num, oneOf, str, tenantRoute } from "../lib.js";

export const ordersRouter = Router();
const canWrite = requirePermission("orders.write");

const orderDto = (o) => ({
  id: o.id, number: Number(o.number), channel: o.channel, status: o.status, paymentStatus: o.payment_status, fulfillmentStatus: o.fulfillment_status,
  fulfillmentType: o.fulfillment_type, currency: o.currency, exchangeRate: Number(o.exchange_rate), subtotal: Number(o.subtotal), discountTotal: Number(o.discount_total),
  taxTotal: Number(o.tax_total), shippingTotal: Number(o.shipping_total), total: Number(o.total), totalVes: Number(o.total_ves),
  customerName: o.customer_name, customerPhone: o.customer_phone, customerDocument: o.customer_document, location: o.location_name ?? null,
  notes: o.notes, placedAt: o.placed_at, completedAt: o.completed_at,
});

ordersRouter.get(
  "/",
  tenantRoute(async (req, _res, db) => {
    const status = oneOf(req.query.status, ["draft", "pending", "confirmed", "preparing", "ready", "out_for_delivery", "completed", "cancelled"], { name: "Estado" });
    const channel = oneOf(req.query.channel, ["online_store", "pos", "whatsapp", "table", "b2b", "marketplace", "api"], { name: "Canal" });
    const pay = oneOf(req.query.paymentStatus, ["unpaid", "pending_verification", "partial", "paid", "refunded", "partially_refunded"], { name: "Pago" });
    const q = str(req.query.q, { name: "Búsqueda", max: 100 });
    const limit = num(req.query.limit, { name: "limit", min: 1, max: 200, int: true }) ?? 50;
    const offset = num(req.query.offset, { name: "offset", min: 0, int: true }) ?? 0;
    const where = `WHERE (@status IS NULL OR o.status = @status) AND (@channel IS NULL OR o.channel = @channel) AND (@pay IS NULL OR o.payment_status = @pay)
                   AND (@q IS NULL OR o.customer_name LIKE N'%' + @q + N'%' OR CAST(o.number AS nvarchar(20)) = @q OR o.customer_document = @q)
                   AND (@from IS NULL OR o.placed_at >= @from) AND (@to IS NULL OR o.placed_at < @to)`;
    const params = { status, channel, pay, q, from: req.query.from ?? null, to: req.query.to ?? null, limit, offset };
    const rows = await db.query(
      `SELECT o.*, l.name AS location_name FROM dbo.orders o LEFT JOIN dbo.locations l ON l.id = o.location_id ${where}
        ORDER BY o.placed_at DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      params,
    );
    const total = await db.one(`SELECT COUNT(*) AS n FROM dbo.orders o ${where}`, params);
    return { items: rows.map(orderDto), total: total.n, limit, offset };
  }),
);

ordersRouter.get(
  "/:id",
  tenantRoute(async (req, _res, db) => {
    const oid = id(req.params.id);
    const o = await db.one("SELECT o.*, l.name AS location_name FROM dbo.orders o LEFT JOIN dbo.locations l ON l.id = o.location_id WHERE o.id = @id", { id: oid });
    if (!o) throw new HttpError(404, "Pedido no encontrado", { code: "NOT_FOUND" });
    const items = await db.query("SELECT id, product_name, variant_name, sku, quantity, unit_price, discount_amount, tax_rate, tax_amount, line_total, prep_status, notes FROM dbo.order_items WHERE order_id = @id", { id: oid });
    const payments = await db.query(
      `SELECT p.id, p.kind, p.currency, p.amount, p.exchange_rate, p.amount_ves, p.amount_order_currency, p.igtf_amount, p.igtf_amount_ves, p.reference, p.status, p.verification_source, p.created_at, pm.name AS method
         FROM dbo.payments p JOIN dbo.payment_methods pm ON pm.id = p.payment_method_id WHERE p.order_id = @id ORDER BY p.created_at`,
      { id: oid },
    );
    const fulfillment = await db.query(
      "SELECT fo.id, fo.status, fo.hold_reason, fo.delivery_method, l.name AS location FROM dbo.fulfillment_orders fo JOIN dbo.locations l ON l.id = fo.assigned_location_id WHERE fo.order_id = @id",
      { id: oid },
    );
    return { ...orderDto(o), items, payments, fulfillment };
  }),
);

/** Cambia el estado operativo (preparación, listo, en camino…) y deja constancia en el historial. */
ordersRouter.post(
  "/:id/status",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const oid = id(req.params.id);
    const to = oneOf(req.body?.status, ["confirmed", "preparing", "ready", "out_for_delivery", "completed", "cancelled"], { name: "Estado", required: true });
    const cur = await db.one("SELECT status, payment_status FROM dbo.orders WHERE id = @id", { id: oid });
    if (!cur) throw new HttpError(404, "Pedido no encontrado", { code: "NOT_FOUND" });
    if (["completed", "cancelled"].includes(cur.status)) throw new HttpError(409, `El pedido ya está ${cur.status === "completed" ? "completado" : "cancelado"}.`, { code: "INVALID_STATE" });
    await db.tx(async (tx) => {
      await tx.query(
        `UPDATE dbo.orders SET status = @to, cancelled_at = CASE WHEN @to = N'cancelled' THEN SYSDATETIMEOFFSET() ELSE cancelled_at END,
                cancel_reason = CASE WHEN @to = N'cancelled' THEN @reason ELSE cancel_reason END WHERE id = @id;
         INSERT INTO dbo.order_status_history (tenant_id, order_id, from_status, to_status, changed_by, note) VALUES (@t, @id, @from, @to, @u, @note);`,
        { id: oid, to, from: cur.status, reason: str(req.body?.reason, { name: "Motivo", max: 255 }), t: req.auth.tenantId, u: req.auth.userId, note: str(req.body?.note, { name: "Nota", max: 255 }) },
      );
      if (to === "cancelled") {
        // Libera el stock apartado y cancela los despachos pendientes.
        await tx.query(
          `UPDATE dbo.inventory_commitments SET status = N'released' WHERE order_id = @id AND status = N'active';
           UPDATE dbo.fulfillment_orders SET status = N'cancelled' WHERE order_id = @id AND status NOT IN (N'fulfilled', N'cancelled');`,
          { id: oid },
        );
      }
    });
    return { ok: true };
  }),
);

/** Confirma o rechaza un pago manual (Zelle, transferencia sin API, Pago Móvil sin banco conectado). */
ordersRouter.post(
  "/:id/payments/:paymentId/review",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const decision = oneOf(req.body?.decision, ["confirm", "reject"], { name: "Decisión", required: true });
    const pay = await db.one("SELECT id, status FROM dbo.payments WHERE id = @p AND order_id = @o", { p: id(req.params.paymentId), o: id(req.params.id) });
    if (!pay) throw new HttpError(404, "Pago no encontrado", { code: "NOT_FOUND" });
    if (pay.status !== "pending_verification") throw new HttpError(409, "Ese pago ya fue revisado.", { code: "INVALID_STATE" });
    let status;
    await db.tx(async (tx) => {
      await tx.query(
        `UPDATE dbo.payments SET status = @s, verification_source = N'manual', verified_by = @u, verified_at = SYSDATETIMEOFFSET() WHERE id = @p`,
        { s: decision === "confirm" ? "confirmed" : "rejected", u: req.auth.userId, p: pay.id },
      );
      status = (await tx.proc("dbo.usp_refresh_order_payment", { order: id(req.params.id) }, { new_status: "nvarchar(20)" })).new_status;
    });
    return { paymentStatus: status };
  }),
);

/** Despacha las órdenes de despacho abiertas del pedido (entrega, retiro o envío con guía). */
ordersRouter.post(
  "/:id/fulfill",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const oid = id(req.params.id);
    const open = await db.query("SELECT id FROM dbo.fulfillment_orders WHERE order_id = @o AND status IN (N'open', N'in_progress', N'ready_for_pickup')", { o: oid });
    if (!open.length) throw new HttpError(409, "No hay despachos listos (revisa si falta el pago o stock).", { code: "INVALID_STATE" });
    const fulfillments = [];
    for (const fo of open) {
      const r = await db.proc(
        "dbo.usp_fulfill",
        { fo: fo.id, carrier: str(req.body?.carrier, { name: "Transportista", max: 50 }), tracking: str(req.body?.tracking, { name: "Guía", max: 100 }), actor: req.auth.userId },
        { fulfillment_id: "uniqueidentifier" },
      );
      fulfillments.push(r.fulfillment_id);
    }
    return { fulfillments };
  }),
);

/** Enruta un pedido de la tienda online a sus sedes (crea las órdenes de despacho). */
ordersRouter.post("/:id/route", canWrite, tenantRoute(async (req, _res, db) => ({ fulfillmentOrders: (await db.proc("dbo.usp_route_order", { order: id(req.params.id) }, { n_fo: "int" })).n_fo })));

export { bad };
