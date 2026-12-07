-- =====================================================================
--  VISTAS (T-SQL). Respetan RLS: las políticas de las tablas base aplican
--  con el usuario que consulta (equivale a security_invoker de PostgreSQL).
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Lo que ve cada canal: productos publicados, precio en referencia y en Bs, y stock
-- vendible (online: suma de sedes que despachan; POS: se consulta por sede en v_inventory)
CREATE OR ALTER VIEW dbo.v_channel_catalog AS
SELECT v.tenant_id, sc.code AS channel, p.id AS product_id, v.id AS variant_id, p.slug, p.name,
       v.name AS variant_name, v.sku, ts.pricing_currency, v.price,
       r.rate AS exchange_rate,
       ROUND(v.price * r.rate / ts.ves_rounding_step, 0) * ts.ves_rounding_step AS price_ves,
       CASE WHEN p.track_inventory = 0 THEN NULL                      -- NULL = sin control de stock
            ELSE COALESCE(SUM(CASE WHEN l.fulfills_online = 1 OR sc.code <> N'online_store'
                                   THEN il.available END), 0)
       END AS available
FROM dbo.product_publications pp
JOIN dbo.sales_channels sc  ON sc.id = pp.channel_id AND sc.is_active = 1
JOIN dbo.products p         ON p.id = pp.product_id AND p.deleted_at IS NULL AND p.status = N'active'
JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_active = 1
JOIN dbo.tenant_settings ts ON ts.tenant_id = v.tenant_id
CROSS APPLY (SELECT dbo.fn_exchange_rate(v.tenant_id, ts.pricing_currency, SYSDATETIMEOFFSET()) AS rate) r
LEFT JOIN dbo.inventory_levels il ON il.variant_id = v.id
LEFT JOIN dbo.locations l ON l.id = il.location_id AND l.is_active = 1
WHERE pp.published_at <= SYSDATETIMEOFFSET()
GROUP BY v.tenant_id, sc.code, p.id, p.slug, p.name, p.track_inventory, v.id, v.name, v.sku, v.price,
         ts.pricing_currency, ts.ves_rounding_step, r.rate;
GO

-- Inventario por sede con los estados de Shopify, incluido "incoming"
CREATE OR ALTER VIEW dbo.v_inventory AS
SELECT il.tenant_id, il.location_id, l.name AS location, il.variant_id, v.sku, p.name AS product,
       il.on_hand, il.available, il.committed,
       il.damaged + il.quality_control + il.safety_stock AS unavailable,
       COALESCE(inc.qty, 0) AS incoming,
       il.min_qty,
       CAST(CASE WHEN il.min_qty IS NOT NULL AND il.available + COALESCE(inc.qty, 0) < il.min_qty THEN 1 ELSE 0 END AS bit) AS needs_reorder
FROM dbo.inventory_levels il
JOIN dbo.locations l ON l.id = il.location_id
JOIN dbo.product_variants v ON v.id = il.variant_id
JOIN dbo.products p ON p.id = v.product_id
OUTER APPLY (
  SELECT SUM(x.q) AS qty FROM (
    SELECT pol.quantity_ordered - pol.quantity_received AS q
    FROM dbo.purchase_order_lines pol JOIN dbo.purchase_orders po ON po.id = pol.purchase_order_id
    WHERE po.status IN (N'ordered', N'partial') AND po.destination_id = il.location_id
      AND pol.variant_id = il.variant_id
    UNION ALL
    SELECT stl.quantity - stl.quantity_received
    FROM dbo.stock_transfer_lines stl JOIN dbo.stock_transfers st ON st.id = stl.transfer_id
    WHERE st.status = N'in_transit' AND st.destination_id = il.location_id AND stl.variant_id = il.variant_id
  ) x) inc;
GO

-- Cuentas por cobrar B2B: lo pendiente descontando pagos y retenciones recibidas
CREATE OR ALTER VIEW dbo.v_receivables AS
SELECT o.tenant_id, o.id AS order_id, o.number, o.customer_id, c.name AS customer, o.currency,
       o.total, COALESCE(pay.paid, 0) AS paid, COALESCE(wh.withheld, 0) AS withheld,
       o.total - COALESCE(pay.paid, 0) - COALESCE(wh.withheld, 0) AS balance,
       o.payment_due_at,
       CASE WHEN DATEDIFF(day, CAST(o.payment_due_at AS date), CAST(SYSDATETIMEOFFSET() AS date)) > 0
            THEN DATEDIFF(day, CAST(o.payment_due_at AS date), CAST(SYSDATETIMEOFFSET() AS date)) ELSE 0 END AS days_overdue
FROM dbo.orders o
LEFT JOIN dbo.customers c ON c.id = o.customer_id
OUTER APPLY (SELECT SUM(CASE WHEN kind = N'payment' THEN amount_order_currency ELSE -amount_order_currency END) AS paid
             FROM dbo.payments WHERE order_id = o.id AND status = N'confirmed') pay
OUTER APPLY (SELECT SUM(w.amount_ves / NULLIF(fd.exchange_rate, 0)) AS withheld
             FROM dbo.withholding_receipts w JOIN dbo.fiscal_documents fd ON fd.id = w.fiscal_document_id
             WHERE fd.order_id = o.id) wh
WHERE o.status <> N'cancelled' AND o.payment_due_at IS NOT NULL
  AND o.payment_status NOT IN (N'paid', N'refunded');
GO

-- Créditos del banco que ningún pedido reclamó (dinero recibido sin venta asociada)
CREATE OR ALTER VIEW dbo.v_bank_unmatched_credits AS
SELECT bt.tenant_id, bt.id, bt.booked_at, bt.amount, bt.currency, bt.reference,
       bt.payer_document, bt.payer_phone, bt.payer_bank_code, bt.match_status,
       DATEDIFF(second, bt.booked_at, SYSDATETIMEOFFSET()) AS age_seconds
FROM dbo.bank_transactions bt
WHERE bt.direction = 'C' AND bt.match_status IN (N'unmatched', N'ambiguous');
GO

-- Pagos confirmados sin respaldo bancario en métodos que deberían tenerlo
-- (lo que primero miraría un cruce SENIAT–banca)
CREATE OR ALTER VIEW dbo.v_payments_without_bank_evidence AS
SELECT p.tenant_id, p.id, p.order_id, p.created_at, p.amount, p.currency, p.reference,
       pm.name AS payment_method, p.verification_source
FROM dbo.payments p
JOIN dbo.payment_methods pm ON pm.id = p.payment_method_id
WHERE p.status = N'confirmed' AND p.kind = N'payment'
  AND pm.method_type IN (N'pago_movil', N'c2p', N'bank_transfer')
  AND p.bank_transaction_id IS NULL;
GO

-- Salud de cada conexión bancaria (últimas 24 h)
CREATE OR ALTER VIEW dbo.v_bank_connection_health AS
SELECT bc.tenant_id, bc.id, pp.name AS provider, bc.status, bc.last_success_at, bc.consecutive_failures,
       COALESCE(m.calls_24h, 0) AS calls_24h,
       COALESCE(m.failures_24h, 0) AS failures_24h,
       m.p95_ms
FROM dbo.bank_connections bc
JOIN dbo.payment_providers pp ON pp.id = bc.provider_id
OUTER APPLY (
  SELECT TOP 1 COUNT(*) OVER () AS calls_24h,
         SUM(CASE WHEN c.outcome IN (N'error', N'timeout') THEN 1 ELSE 0 END) OVER () AS failures_24h,
         PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY c.duration_ms) OVER () AS p95_ms
  FROM dbo.bank_api_calls c
  WHERE c.bank_connection_id = bc.id AND c.created_at > DATEADD(hour, -24, SYSDATETIMEOFFSET())
) m;
GO

-- Libro de ventas (base para la declaración de IVA)
CREATE OR ALTER VIEW dbo.v_sales_book AS
SELECT fd.tenant_id, CAST(fd.issued_at AS date) AS fecha, fd.document_type, fd.series,
       fd.document_number, fd.control_number,
       CONCAT(fd.customer_doc_type, N'-', fd.customer_doc_number) AS rif_cliente,
       fd.customer_name, fd.total_ves, fd.exempt_amount_ves, fd.tax_base_ves,
       fd.iva_amount_ves, fd.igtf_amount_ves, fd.exchange_rate, fd.status
FROM dbo.fiscal_documents fd
WHERE fd.status IN (N'issued', N'voided');
GO
