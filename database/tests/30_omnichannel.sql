-- Omnicanal estilo Shopify en un comercio con depósito + 2 tiendas. Corre después de 10 y 20.
-- Equivale a implementation/tests/test_omnichannel.sql (PostgreSQL). Todo se ejecuta como app_rw
-- (sin privilegios) para validar a la vez los procedimientos y las políticas RLS.
SET NOCOUNT ON; SET QUOTED_IDENTIFIER ON;
DECLARE @S nvarchar(40) = N'omnicanal';
DECLARE @ok bit, @x decimal(38,8), @txt nvarchar(200), @threw bit, @errno int, @n int;
DECLARE @ferre   uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'ferre');
DECLARE @arepera uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'la-arepera');
DECLARE @rate decimal(20,8) = dbo.fn_exchange_rate(@ferre, N'USD', SYSDATETIMEOFFSET());
DECLARE @principal uniqueidentifier, @dep uniqueidentifier = NEWID(), @cha uniqueidentifier = NEWID();
DECLARE @taladro uniqueidentifier, @p_torn uniqueidentifier = NEWID(), @torn uniqueidentifier = NEWID(),
        @p_cinta uniqueidentifier = NEWID(), @cinta uniqueidentifier = NEWID();
DECLARE @pm_bs uniqueidentifier, @empresa uniqueidentifier = NEWID(), @maria uniqueidentifier = NEWID();
SELECT @principal = id FROM dbo.locations WHERE tenant_id = @ferre AND code = N'PRINCIPAL';
SELECT @taladro = v.id FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id WHERE p.tenant_id = @ferre AND p.slug = N'taladro-1-2';
SELECT @pm_bs = id FROM dbo.payment_methods WHERE tenant_id = @ferre AND name = N'Efectivo Bs';

EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @ferre;

PRINT N'== Sedes: depósito que envía, tienda principal y tienda con delivery y retiro';
UPDATE dbo.locations SET ships_orders = 1, routing_priority = 100, latitude = 10.4806, longitude = -66.9036 WHERE id = @principal;
INSERT INTO dbo.locations (id, tenant_id, code, name, kind, sells_in_person, ships_orders, local_delivery, is_pickup_point, routing_priority, latitude, longitude)
VALUES (@dep, @ferre, N'DEP', N'Depósito Valencia', N'warehouse', 0, 1, 0, 0, 10, 10.1620, -68.0077),
       (@cha, @ferre, N'CHA', N'Tienda Chacao', N'store', 1, 0, 1, 1, 50, 10.4961, -66.8530);

PRINT N'== Catálogo: un solo producto publicado en tienda online y POS';
INSERT INTO dbo.products (id, tenant_id, name, slug, track_inventory) VALUES
  (@p_torn, @ferre, N'Tornillos 1" caja x100', N'tornillos-1', 1), (@p_cinta, @ferre, N'Cinta métrica 5 m', N'cinta-5m', 1);
INSERT INTO dbo.product_variants (id, tenant_id, product_id, sku, price, is_default) VALUES
  (@torn, @ferre, @p_torn, N'TOR-100', 3, 1), (@cinta, @ferre, @p_cinta, N'CIN-5', 6, 1);
INSERT INTO dbo.product_publications (tenant_id, product_id, channel_id)
SELECT @ferre, p.id, sc.id FROM dbo.products p CROSS JOIN dbo.sales_channels sc
 WHERE p.id IN (@p_torn, @p_cinta) AND sc.tenant_id = @ferre AND sc.code IN (N'online_store', N'pos');
INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity) VALUES
  (@ferre, @torn, @dep, N'initial', 50), (@ferre, @torn, @cha, N'initial', 5),
  (@ferre, @taladro, @dep, N'initial', 20), (@ferre, @cinta, @principal, N'initial', 3);
SELECT @x = on_hand FROM dbo.v_inventory WHERE variant_id = @torn AND location_id = @dep;
EXEC tst.assert_eq @S, N'v_inventory: tornillos en el depósito = 50', @x, 50, 0;

INSERT INTO dbo.customers (id, tenant_id, document_type, document_number, name, customer_kind, payment_terms_days, credit_limit)
VALUES (@empresa, @ferre, 'J', N'298765432', N'Construcciones Ávila C.A.', N'company', 30, 5000);
INSERT INTO dbo.customers (id, tenant_id, document_type, document_number, name) VALUES (@maria, @ferre, 'V', N'20111222', N'María Gómez');

-- ---------------------------------------------------------------------
PRINT N'== 1. Pedido online con envío a Valencia: una sola sede cubre todo -> Depósito';
DECLARE @o1 uniqueidentifier = NEWID(), @nfo int, @pst nvarchar(20), @fo uniqueidentifier, @fid uniqueidentifier;
INSERT INTO dbo.orders (id, tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type, shipping_address)
VALUES (@o1, @ferre, N'online_store', @maria, N'USD', @rate, 120, ROUND(120 * @rate, 2), N'shipping', N'{"city":"Valencia","latitude":10.16,"longitude":-68.0}');
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total) VALUES
  (@ferre, @o1, @taladro, N'Taladro 1/2"', 2, 45, 90), (@ferre, @o1, @torn, N'Tornillos', 10, 3, 30);
EXEC dbo.usp_route_order @o1, @nfo OUTPUT;
DECLARE @sede nvarchar(255), @hold nvarchar(30), @fst nvarchar(20);
SELECT @sede = l.name, @fst = fo.status, @hold = fo.hold_reason FROM dbo.fulfillment_orders fo JOIN dbo.locations l ON l.id = fo.assigned_location_id WHERE fo.order_id = @o1;
EXEC tst.assert_eq @S, N'1 orden de despacho', @nfo, 1, 0;
EXEC tst.assert_str @S, N'La sede asignada es el Depósito Valencia', @sede, N'Depósito Valencia';
SET @txt = CONCAT(@fst, N'/', @hold);
EXEC tst.assert_str @S, N'En espera de pago (sin pagar)', @txt, N'on_hold/awaiting_payment';
INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (@ferre, @o1, @pm_bs, N'VES', ROUND(120 * @rate, 2), 1, ROUND(120 * @rate, 2), 120);
EXEC dbo.usp_refresh_order_payment @o1, @pst OUTPUT;
EXEC tst.assert_str @S, N'Pedido 1 pagado', @pst, N'paid';
SELECT @fo = id, @fst = status FROM dbo.fulfillment_orders WHERE order_id = @o1;
EXEC tst.assert_str @S, N'Despacho liberado al pagar', @fst, N'open';
EXEC dbo.usp_fulfill @fo, N'MRW', N'MRW-778899', NULL, @fid OUTPUT;
DECLARE @os nvarchar(20), @fs nvarchar(20), @track nvarchar(100);
SELECT @os = status, @fs = fulfillment_status FROM dbo.orders WHERE id = @o1;
SELECT @track = tracking_number FROM dbo.fulfillments WHERE id = @fid;
EXEC tst.assert_str @S, N'Pedido 1 completado', @os, N'completed';
EXEC tst.assert_str @S, N'Guía registrada', @track, N'MRW-778899';
SELECT @x = on_hand FROM dbo.inventory_levels WHERE variant_id = @taladro AND location_id = @dep;
EXEC tst.assert_eq @S, N'Taladro en depósito baja 20 -> 18', @x, 18, 0;

-- ---------------------------------------------------------------------
PRINT N'== 2. Ninguna sede tiene todo: tornillos (solo depósito) + cinta (solo principal) -> se divide';
DECLARE @o2 uniqueidentifier = NEWID(), @locs int;
INSERT INTO dbo.orders (id, tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type)
VALUES (@o2, @ferre, N'online_store', N'USD', @rate, 15, ROUND(15 * @rate, 2), N'shipping');
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total) VALUES
  (@ferre, @o2, @torn, N'Tornillos', 3, 3, 9), (@ferre, @o2, @cinta, N'Cinta métrica', 1, 6, 6);
EXEC dbo.usp_route_order @o2, @nfo OUTPUT;
SELECT @locs = COUNT(DISTINCT assigned_location_id) FROM dbo.fulfillment_orders WHERE order_id = @o2;
EXEC tst.assert_eq @S, N'El pedido se divide en 2 órdenes de despacho', @nfo, 2, 0;
EXEC tst.assert_eq @S, N'En 2 sedes distintas', @locs, 2, 0;

-- ---------------------------------------------------------------------
PRINT N'== 3. Compra online, retiro en Tienda Chacao sin stock -> traslado desde el depósito';
DECLARE @o3 uniqueidentifier = NEWID(), @tr uniqueidentifier = NEWID();
INSERT INTO dbo.orders (id, tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (@o3, @ferre, N'online_store', @maria, N'USD', @rate, 90, ROUND(90 * @rate, 2), N'pickup', @cha);
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (@ferre, @o3, @taladro, N'Taladro 1/2"', 2, 45, 90);
EXEC dbo.usp_route_order @o3, @nfo OUTPUT;
SELECT @fo = id, @fst = status, @hold = hold_reason FROM dbo.fulfillment_orders WHERE order_id = @o3;
SET @txt = CONCAT(@fst, N'/', @hold);
EXEC tst.assert_str @S, N'Sin stock en Chacao => esperando traslado', @txt, N'on_hold/awaiting_transfer';

INSERT INTO dbo.stock_transfers (id, tenant_id, number, origin_id, destination_id, reason, order_id)
VALUES (@tr, @ferre, N'TR-0001', @dep, @cha, N'pickup_order', @o3);
INSERT INTO dbo.stock_transfer_lines (tenant_id, transfer_id, variant_id, quantity) VALUES (@ferre, @tr, @taladro, 2);
EXEC dbo.usp_ship_transfer @tr, NULL;
DECLARE @incoming decimal(14,3);
SELECT @incoming = incoming FROM dbo.v_inventory WHERE variant_id = @taladro AND location_id = @cha;
EXEC tst.assert_eq @S, N'En tránsito: incoming en Chacao = 2', @incoming, 2, 0;
SELECT @x = on_hand FROM dbo.inventory_levels WHERE variant_id = @taladro AND location_id = @dep;
EXEC tst.assert_eq @S, N'Origen: depósito 18 -> 16', @x, 16, 0;
EXEC dbo.usp_receive_transfer @tr, NULL;
SELECT @fst = status, @hold = hold_reason FROM dbo.fulfillment_orders WHERE id = @fo;
SET @txt = CONCAT(@fst, N'/', @hold);
EXEC tst.assert_str @S, N'Recibido pero sin pagar => espera de pago', @txt, N'on_hold/awaiting_payment';
INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (@ferre, @o3, @pm_bs, N'VES', ROUND(90 * @rate, 2), 1, ROUND(90 * @rate, 2), 90);
EXEC dbo.usp_refresh_order_payment @o3, @pst OUTPUT;
SELECT @fst = status FROM dbo.fulfillment_orders WHERE id = @fo;
EXEC tst.assert_str @S, N'Pagado => despacho abierto', @fst, N'open';
UPDATE dbo.fulfillment_orders SET status = N'ready_for_pickup', ready_at = SYSDATETIMEOFFSET() WHERE id = @fo;
EXEC dbo.usp_fulfill @fo, NULL, NULL, NULL, @fid OUTPUT;
SELECT @os = status, @fs = fulfillment_status FROM dbo.orders WHERE id = @o3;
EXEC tst.assert_str @S, N'Pedido 3 completado tras el retiro', @os, N'completed';

-- ---------------------------------------------------------------------
PRINT N'== 4. Delivery local: solo Chacao hace delivery propio';
DECLARE @o4 uniqueidentifier = NEWID(), @dm nvarchar(20);
INSERT INTO dbo.orders (id, tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type, shipping_address)
VALUES (@o4, @ferre, N'whatsapp', N'USD', @rate, 6, ROUND(6 * @rate, 2), N'local_delivery', N'{"latitude":10.49,"longitude":-66.85}');
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (@ferre, @o4, @torn, N'Tornillos', 2, 3, 6);
EXEC dbo.usp_route_order @o4, @nfo OUTPUT;
SELECT @sede = l.name, @dm = fo.delivery_method FROM dbo.fulfillment_orders fo JOIN dbo.locations l ON l.id = fo.assigned_location_id WHERE fo.order_id = @o4;
EXEC tst.assert_str @S, N'Delivery local sale de Tienda Chacao', @sede, N'Tienda Chacao';
EXEC tst.assert_str @S, N'Método de entrega local_delivery', @dm, N'local_delivery';

-- ---------------------------------------------------------------------
PRINT N'== 5. Venta en el POS de Chacao: se despacha en el acto';
DECLARE @o5 uniqueidentifier = NEWID();
INSERT INTO dbo.orders (id, tenant_id, channel, location_id, currency, exchange_rate, total, total_ves, fulfillment_type)
VALUES (@o5, @ferre, N'pos', @cha, N'USD', @rate, 3, ROUND(3 * @rate, 2), N'in_store');
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (@ferre, @o5, @torn, N'Tornillos', 1, 3, 3);
INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (@ferre, @o5, @pm_bs, N'VES', ROUND(3 * @rate, 2), 1, ROUND(3 * @rate, 2), 3);
EXEC dbo.usp_route_order @o5, @nfo OUTPUT;
EXEC dbo.usp_refresh_order_payment @o5, @pst OUTPUT;
SELECT @fo = id FROM dbo.fulfillment_orders WHERE order_id = @o5;
EXEC dbo.usp_fulfill @fo, NULL, NULL, NULL, @fid OUTPUT;
SELECT @os = status, @fs = fulfillment_status FROM dbo.orders WHERE id = @o5;
SELECT @x = on_hand FROM dbo.inventory_levels WHERE variant_id = @torn AND location_id = @cha;
EXEC tst.assert_str @S, N'Venta POS completada', @os, N'completed';
EXEC tst.assert_eq @S, N'Tornillos en Chacao 5 -> 4', @x, 4, 0;

-- ---------------------------------------------------------------------
PRINT N'== 6. Devolución cruzada: el pedido 1 (enviado desde Valencia) se devuelve en Chacao';
DECLARE @oi_tal uniqueidentifier, @r1 uniqueidentifier = NEWID(), @r2 uniqueidentifier = NEWID(), @refund decimal(20,4);
SELECT @oi_tal = id FROM dbo.order_items WHERE order_id = @o1 AND variant_id = @taladro;
INSERT INTO dbo.returns (id, tenant_id, order_id, number, channel, received_at_location_id, status, refund_method)
VALUES (@r1, @ferre, @o1, N'DEV-0001', N'pos', @cha, N'open', N'original');
INSERT INTO dbo.return_lines (tenant_id, return_id, order_item_id, quantity, reason, condition) VALUES
  (@ferre, @r1, @oi_tal, 1, N'changed_mind', N'resellable'), (@ferre, @r1, @oi_tal, 1, N'defective', N'damaged');
EXEC dbo.usp_process_return @r1, NULL, @refund OUTPUT;
EXEC tst.assert_eq @S, N'Reembolso = 2 taladros = 90 USD', @refund, 90, 0.005;
SELECT @txt = payment_status FROM dbo.orders WHERE id = @o1;
EXEC tst.assert_str @S, N'Pedido 1 parcialmente reembolsado', @txt, N'partially_refunded';
DECLARE @refund_ves decimal(20,2);
SELECT @refund_ves = amount FROM dbo.payments WHERE order_id = @o1 AND kind = N'refund';
SET @x = ROUND(90 * @rate, 2);
EXEC tst.assert_eq @S, N'Pago de reembolso en Bs a la tasa original', @refund_ves, @x, 0.01;
DECLARE @oh decimal(14,3), @dmg decimal(14,3), @avail decimal(14,3);
SELECT @oh = on_hand, @dmg = damaged, @avail = available FROM dbo.inventory_levels WHERE variant_id = @taladro AND location_id = @cha;
EXEC tst.assert_eq @S, N'Chacao recibe 2 unidades (on_hand 2)', @oh, 2, 0;
EXEC tst.assert_eq @S, N'Una de ellas dañada (no vendible)', @dmg, 1, 0;
EXEC tst.assert_eq @S, N'Disponible = 1', @avail, 1, 0;

INSERT INTO dbo.returns (id, tenant_id, order_id, number, channel, received_at_location_id, status, refund_method)
VALUES (@r2, @ferre, @o1, N'DEV-0002', N'pos', @cha, N'open', N'original');
INSERT INTO dbo.return_lines (tenant_id, return_id, order_item_id, quantity) VALUES (@ferre, @r2, @oi_tal, 1);
SET @threw = 0; SET @errno = NULL;
BEGIN TRY EXEC dbo.usp_process_return @r2, NULL, @refund OUTPUT; END TRY
BEGIN CATCH SET @threw = 1; SET @errno = ERROR_NUMBER(); IF XACT_STATE() <> 0 ROLLBACK; END CATCH
SET @ok = IIF(@threw = 1 AND @errno = 50003, 1, 0);
EXEC tst.assert @S, N'No se puede devolver más de lo vendido (50003)', @ok;

-- ---------------------------------------------------------------------
PRINT N'== 7. Conteo en Chacao: faltó 1 caja de tornillos';
DECLARE @cnt uniqueidentifier = NEWID();
INSERT INTO dbo.inventory_counts (id, tenant_id, location_id, scope) VALUES (@cnt, @ferre, @cha, N'Pasillo tornillería');
INSERT INTO dbo.inventory_count_lines (tenant_id, count_id, variant_id, expected, counted)
SELECT @ferre, @cnt, @torn, on_hand, on_hand - 1 FROM dbo.inventory_levels WHERE variant_id = @torn AND location_id = @cha;
EXEC dbo.usp_apply_inventory_count @cnt, NULL, @n OUTPUT;
SELECT @x = on_hand FROM dbo.inventory_levels WHERE variant_id = @torn AND location_id = @cha;
EXEC tst.assert_eq @S, N'Un ajuste aplicado', @n, 1, 0;
EXEC tst.assert_eq @S, N'Tornillos en Chacao 4 -> 3', @x, 3, 0;

-- ---------------------------------------------------------------------
PRINT N'== 8. Orden de compra al proveedor -> aparece como incoming en el depósito';
DECLARE @sup uniqueidentifier = NEWID(), @po uniqueidentifier = NEWID();
INSERT INTO dbo.suppliers (id, tenant_id, name, rif) VALUES (@sup, @ferre, N'Tornillería Nacional', N'J-30111222-3');
INSERT INTO dbo.purchase_orders (id, tenant_id, number, supplier_id, destination_id, status, expected_at)
VALUES (@po, @ferre, N'OC-0001', @sup, @dep, N'ordered', DATEADD(day, 7, CAST(SYSDATETIMEOFFSET() AS date)));
INSERT INTO dbo.purchase_order_lines (tenant_id, purchase_order_id, variant_id, quantity_ordered, unit_cost) VALUES (@ferre, @po, @torn, 100, 1.2);
SELECT @incoming = incoming FROM dbo.v_inventory WHERE variant_id = @torn AND location_id = @dep;
EXEC tst.assert_eq @S, N'Incoming del depósito = 100', @incoming, 100, 0;

-- ---------------------------------------------------------------------
PRINT N'== 9. Venta B2B a crédito: compromiso firme; cuenta por cobrar con retención';
DECLARE @o9 uniqueidentifier = NEWID(), @fd9 uniqueidentifier = NEWID(), @firm bit, @bal decimal(20,4);
INSERT INTO dbo.orders (id, tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type, payment_due_at, location_id)
VALUES (@o9, @ferre, N'b2b', @empresa, N'USD', @rate, 90, ROUND(90 * @rate, 2), N'in_store', DATEADD(day, 30, SYSDATETIMEOFFSET()), @dep);
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total, tax_rate, tax_amount)
VALUES (@ferre, @o9, @torn, N'Tornillos', 30, 3, 90, 16, 12.41);
EXEC dbo.usp_route_order @o9, @nfo OUTPUT;
SELECT @fst = fo.status, @firm = IIF(c.expires_at IS NULL, 1, 0) FROM dbo.fulfillment_orders fo JOIN dbo.inventory_commitments c ON c.order_id = fo.order_id WHERE fo.order_id = @o9;
EXEC tst.assert_str @S, N'B2B a crédito: despacho abierto sin esperar pago', @fst, N'open';
EXEC tst.assert @S, N'Compromiso firme (sin vencimiento)', @firm;
INSERT INTO dbo.fiscal_documents (id, tenant_id, order_id, document_type, issuing_mode, document_number, emitter_rif, emitter_name,
       customer_id, customer_name, exchange_rate, exchange_rate_date, tax_base_ves, iva_amount_ves, total_ves, status)
VALUES (@fd9, @ferre, @o9, N'invoice', N'digital', N'00000001', N'J-50000000-1', N'Ferretería El Tornillo', @empresa,
        N'Construcciones Ávila C.A.', @rate, CAST(SYSDATETIMEOFFSET() AS date), ROUND(77.59 * @rate, 2), ROUND(12.41 * @rate, 2), ROUND(90 * @rate, 2), N'issued');
INSERT INTO dbo.withholding_receipts (tenant_id, customer_id, fiscal_document_id, tax, receipt_number, receipt_date, fiscal_period, base_ves, rate, amount_ves)
VALUES (@ferre, @empresa, @fd9, N'IVA', N'20261000000123', CAST(SYSDATETIMEOFFSET() AS date), '2026-10', ROUND(12.41 * @rate, 2), 75, ROUND(12.41 * 0.75 * @rate, 2));
SELECT @bal = balance FROM dbo.v_receivables WHERE order_id = @o9;
SET @x = 90 - ROUND(12.41 * 0.75 * @rate, 2) / @rate;
EXEC tst.assert_eq @S, N'Saldo por cobrar = 90 - retención IVA (75%)', @bal, @x, 0.01;

-- ---------------------------------------------------------------------
PRINT N'== 10. Tarjeta de regalo: se canjea en cualquier canal, no puede quedar negativa';
DECLARE @gc uniqueidentifier = NEWID(), @bal_gc decimal(20,4);
INSERT INTO dbo.gift_cards (id, tenant_id, code_hash, last_chars, initial_value, balance, customer_id)
VALUES (@gc, @ferre, CONVERT(nvarchar(128), HASHBYTES('SHA2_256', N'GIFT-ABCD-1234'), 2), '1234', 20, 20, @maria);
INSERT INTO dbo.gift_card_transactions (tenant_id, gift_card_id, amount, order_id) VALUES (@ferre, @gc, -5, @o5);
SELECT @bal_gc = balance FROM dbo.gift_cards WHERE id = @gc;
EXEC tst.assert_eq @S, N'Saldo de la tarjeta 20 - 5 = 15', @bal_gc, 15, 0;
SET @threw = 0;
BEGIN TRY INSERT INTO dbo.gift_card_transactions (tenant_id, gift_card_id, amount) VALUES (@ferre, @gc, -20); END TRY
BEGIN CATCH SET @threw = 1; IF XACT_STATE() <> 0 ROLLBACK; END CATCH
EXEC tst.assert @S, N'Canje mayor al saldo rechazado (ck_gift_balance)', @threw;
SELECT @bal_gc = balance FROM dbo.gift_cards WHERE id = @gc;
EXEC tst.assert_eq @S, N'El saldo no cambió tras el canje rechazado', @bal_gc, 15, 0;

-- ---------------------------------------------------------------------
PRINT N'== 11. Eventos emitidos para webhooks / ERP (outbox)';
DECLARE @t NVARCHAR(40);
DECLARE topics CURSOR LOCAL FAST_FORWARD FOR SELECT value FROM STRING_SPLIT(N'orders/create,orders/paid,fulfillments/create,inventory_levels/update,returns/insert,returns/update', N',');
OPEN topics; FETCH NEXT FROM topics INTO @t;
WHILE @@FETCH_STATUS = 0
BEGIN
  SELECT @n = COUNT(*) FROM dbo.event_outbox WHERE tenant_id = @ferre AND topic = @t;
  SET @ok = IIF(@n > 0, 1, 0); SET @txt = CONCAT(N'Evento ', @t, N' (', @n, N')');
  EXEC tst.assert @S, @txt, @ok;
  FETCH NEXT FROM topics INTO @t;
END
CLOSE topics; DEALLOCATE topics;

-- ---------------------------------------------------------------------
PRINT N'== 12. Lo que ve cada canal';
SELECT @x = price_ves FROM dbo.v_channel_catalog WHERE channel = N'pos' AND slug = N'tornillos-1';
SET @x = @x - ROUND(3 * @rate, 2);
EXEC tst.assert_eq @S, N'POS: tornillos 3 USD en Bs a la tasa del comercio', @x, 0, 0.01;
SELECT @n = COUNT(*) FROM dbo.v_channel_catalog WHERE slug = N'tornillos-1';
EXEC tst.assert_eq @S, N'Tornillos publicado en 2 canales', @n, 2, 0;
REVERT;

PRINT N'== RLS: la arepera no ve despachos, traslados ni retornos del otro comercio';
EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;
SELECT @n = (SELECT COUNT(*) FROM dbo.stock_transfers) + (SELECT COUNT(*) FROM dbo.returns)
          + (SELECT COUNT(*) FROM dbo.event_outbox WHERE tenant_id <> @arepera)
          + (SELECT COUNT(*) FROM dbo.fulfillment_orders fo JOIN dbo.locations l ON l.id = fo.assigned_location_id WHERE l.name IN (N'Depósito Valencia', N'Tienda Chacao'));
REVERT;
EXEC tst.assert_eq @S, N'Aislamiento total entre comercios', @n, 0, 0;
GO
