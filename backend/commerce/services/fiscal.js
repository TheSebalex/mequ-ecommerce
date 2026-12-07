// Documento fiscal (factura) de un pedido. La factura se expresa en bolívares a la tasa congelada del pedido;
// el IGTF va aparte. El modo sale de fiscal_settings.pos_mode:
//   none            no se emite documento (venta sin factura fiscal)
//   fiscal_printer  la máquina fiscal ya la emitió: se registra como 'issued' con el número que reporte el POS
//   preprinted      forma libre/talonario autorizado: 'issued' con el correlativo del sistema
//   digital         imprenta digital autorizada: queda 'pending' hasta que el adaptador del proveedor la emita
import crypto from "node:crypto";
import { round2 } from "@ecom/pos-core/pricing";
import { money } from "../db.js";

/**
 * Crea el documento fiscal del pedido si el comercio factura en el POS y tiene RIF. Devuelve
 * { id, number, status, mode } o null si no corresponde. Se llama dentro de la transacción de la venta.
 */
export const createInvoiceForOrder = async (tx, { tenantId, orderId, userId = null, controlNumber = null }) => {
  const fs = await tx.one("SELECT pos_mode FROM dbo.fiscal_settings WHERE tenant_id = @t", { t: tenantId });
  if (!fs || fs.pos_mode === "none") return null;
  const tenant = await tx.one("SELECT rif, legal_name, trade_name, fiscal_address FROM dbo.tenants WHERE id = @t", { t: tenantId });
  if (!tenant?.rif) return null;

  const order = await tx.one("SELECT * FROM dbo.orders WHERE id = @o", { o: orderId });
  const customer = order.customer_id ? await tx.one("SELECT document_type, document_number, name, fiscal_address FROM dbo.customers WHERE id = @c", { c: order.customer_id }) : null;
  const rate = Number(order.exchange_rate);
  const items = await tx.query(
    `SELECT oi.id, oi.product_name, oi.variant_name, oi.sku, oi.variant_id, oi.quantity, oi.unit_price, oi.discount_amount, oi.tax_rate, oi.tax_amount, oi.line_total,
            COALESCE(tr.code, CASE WHEN oi.tax_rate = 0 THEN N'E' ELSE N'G' END) AS tax_code
       FROM dbo.order_items oi LEFT JOIN dbo.tax_rates tr ON tr.id = oi.tax_rate_id WHERE oi.order_id = @o AND oi.is_gift_card = 0`,
    { o: orderId },
  );
  const igtf = await tx.one("SELECT COALESCE(SUM(igtf_amount_ves), 0) AS igtf, COALESCE(SUM(CASE WHEN igtf_amount > 0 THEN amount_ves END), 0) AS base FROM dbo.payments WHERE order_id = @o AND kind = N'payment' AND status = N'confirmed'", { o: orderId });

  const byCode = new Map();
  let exempt = 0;
  let base = 0;
  let iva = 0;
  const lines = items.map((it) => {
    const gross = Number(it.line_total);
    const tax = Number(it.tax_amount);
    const net = gross - tax;
    const line = {
      id: crypto.randomUUID(), item: it, descr: [it.product_name, it.variant_name].filter(Boolean).join(" "),
      unitVes: round2((Number(it.unit_price) / (1 + Number(it.tax_rate) / 100)) * rate), discVes: round2(Number(it.discount_amount) * rate),
      taxVes: round2(tax * rate), totalVes: round2(gross * rate), netVes: round2(net * rate),
    };
    if (it.tax_code === "E" || Number(it.tax_rate) === 0) exempt += line.totalVes;
    else {
      base += line.netVes;
      iva += line.taxVes;
    }
    const agg = byCode.get(it.tax_code) ?? { rate: Number(it.tax_rate), base: 0, amount: 0 };
    agg.base += it.tax_code === "E" ? line.totalVes : line.netVes;
    agg.amount += line.taxVes;
    byCode.set(it.tax_code, agg);
    return line;
  });

  const seq = await tx.proc("dbo.usp_next_document_number", { tenant: tenantId, type: "invoice", series: "A" }, { n: "bigint" });
  const number = String(seq.n).padStart(8, "0");
  const status = fs.pos_mode === "digital" ? "pending" : "issued";
  const docId = crypto.randomUUID();
  await tx.query(
    `INSERT INTO dbo.fiscal_documents (id, tenant_id, order_id, document_type, issuing_mode, series, document_number, control_number, status,
        emitter_rif, emitter_name, emitter_address, customer_id, customer_doc_type, customer_doc_number, customer_name, customer_address,
        reference_currency, exchange_rate, exchange_rate_date, exempt_amount_ves, tax_base_ves, iva_amount_ves, igtf_base_ves, igtf_amount_ves,
        total_ves, total_reference, issued_at, created_by)
     VALUES (@id, @t, @o, N'invoice', @mode, N'A', @num, @ctrl, @status, @rif, @ename, @eaddr, @cid, @cdt, @cdn, @cname, @caddr,
        @cur, @rate, CAST(@placed AS date), @exempt, @base, @iva, @ibase, @igtf, @total, @totalRef, CASE WHEN @status = N'issued' THEN SYSDATETIMEOFFSET() END, @u)`,
    {
      id: docId, t: tenantId, o: orderId, mode: fs.pos_mode, num: number, ctrl: controlNumber, status, rif: tenant.rif, ename: tenant.legal_name || tenant.trade_name,
      eaddr: tenant.fiscal_address, cid: order.customer_id, cdt: customer?.document_type ?? null, cdn: customer?.document_number ?? null,
      cname: customer?.name ?? order.customer_name ?? "Consumidor final", caddr: customer?.fiscal_address ?? null, cur: order.currency, rate: money(rate),
      placed: order.placed_at, exempt: money(round2(exempt)), base: money(round2(base)), iva: money(round2(iva)), ibase: money(Number(igtf.base)), igtf: money(Number(igtf.igtf)),
      total: money(round2(Number(order.total) * rate)), totalRef: money(Number(order.total)), u: userId,
    },
  );
  for (const l of lines) {
    await tx.query(
      `INSERT INTO dbo.fiscal_document_lines (id, tenant_id, fiscal_document_id, order_item_id, variant_id, sku, description, quantity, unit_price_ves, discount_ves, tax_code, tax_rate, tax_amount_ves, line_total_ves)
       VALUES (@id, @t, @d, @oi, @v, @sku, @descr, @q, @unit, @disc, @code, @rate, @tax, @total)`,
      { id: l.id, t: tenantId, d: docId, oi: l.item.id, v: l.item.variant_id, sku: l.item.sku, descr: l.descr.slice(0, 255), q: Number(l.item.quantity), unit: money(l.unitVes), disc: money(l.discVes), code: l.item.tax_code, rate: Number(l.item.tax_rate), tax: money(l.taxVes), total: money(l.totalVes) },
    );
  }
  for (const [code, agg] of byCode) {
    await tx.query("INSERT INTO dbo.fiscal_document_taxes (tenant_id, fiscal_document_id, tax_code, tax_rate, base_ves, amount_ves) VALUES (@t, @d, @c, @r, @b, @a)", {
      t: tenantId, d: docId, c: code, r: agg.rate, b: money(round2(agg.base)), a: money(round2(agg.amount)),
    });
  }
  return { id: docId, number, series: "A", status, mode: fs.pos_mode };
};
