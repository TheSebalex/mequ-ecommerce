-- Flujo operativo + aislamiento RLS con un usuario de aplicación sin privilegios.
-- Equivale a implementation/tests/test_operations.sql (PostgreSQL).
SET NOCOUNT ON; SET QUOTED_IDENTIFIER ON;
DECLARE @S nvarchar(40) = N'operaciones';
DECLARE @ok bit, @x decimal(38,8), @txt nvarchar(200);
DECLARE @arepera uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'la-arepera');
DECLARE @ferre   uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'ferre');
DECLARE @n int, @n2 int, @threw bit, @a decimal(38,8);
PRINT N'== RLS: el tenant solo ve sus productos y las tasas globales';

EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;
SELECT @n = COUNT(*) FROM dbo.products;
SELECT @n2 = COUNT(*) FROM dbo.exchange_rates WHERE source = N'custom';
REVERT;
EXEC tst.assert_eq @S, N'RLS: la arepera ve 1 producto (el suyo)', @n, 1, 0;
EXEC tst.assert_eq @S, N'RLS: no ve tasas personalizadas de otro comercio', @n2, 0, 0;

SET @threw = 0;
EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;
BEGIN TRY
  INSERT INTO dbo.brands (tenant_id, name, slug) VALUES (@ferre, N'X', N'x');
END TRY
BEGIN CATCH SET @threw = 1; END CATCH
REVERT;
EXEC tst.assert @S, N'RLS: escribir en otro comercio es rechazado', @threw;

-- ---------------------------------------------------------------------
PRINT N'== Precio en Bs con la tasa BCV vigente';
DECLARE @rate decimal(20,8) = dbo.fn_exchange_rate(@arepera, N'USD', SYSDATETIMEOFFSET());
EXEC tst.assert_eq @S, N'Tasa BCV vigente = 883,3963', @rate, 883.3963, 0.00001;
EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;
SELECT @a = price_ves FROM dbo.v_channel_catalog WHERE channel = N'online_store' AND slug = N'reina-pepiada';
REVERT;
EXEC tst.assert_eq @S, N'v_channel_catalog: 4,5 USD = 3975,28 Bs', @a, 3975.28, 0.01;

-- ---------------------------------------------------------------------
PRINT N'== Venta POS con pago mixto: $10 efectivo (IGTF 3%) + resto por Pago Móvil';
DECLARE @loc uniqueidentifier, @owner uniqueidentifier, @reg uniqueidentifier = NEWID(), @ses uniqueidentifier = NEWID();
SELECT @loc = default_location_id FROM dbo.tenant_settings WHERE tenant_id = @arepera;
SELECT @owner = user_id FROM dbo.tenant_members WHERE tenant_id = @arepera AND is_owner = 1;
DECLARE @var uniqueidentifier, @price decimal(20,4);
SELECT @var = v.id, @price = v.price FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id
 WHERE p.tenant_id = @arepera AND p.slug = N'reina-pepiada';
DECLARE @ord uniqueidentifier = NEWID(), @total decimal(20,4) = 4 * @price;

EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;
INSERT INTO dbo.registers (id, tenant_id, location_id, name) VALUES (@reg, @arepera, @loc, N'Caja 1');
INSERT INTO dbo.register_sessions (id, tenant_id, register_id, opened_by) VALUES (@ses, @arepera, @reg, @owner);
INSERT INTO dbo.orders (id, tenant_id, channel, location_id, register_session_id, status, currency, exchange_rate,
                        subtotal, tax_total, total, total_ves, fulfillment_type)
VALUES (@ord, @arepera, N'pos', @loc, @ses, N'confirmed', N'USD', @rate,
        ROUND(@total / 1.16, 4), ROUND(@total - @total / 1.16, 4), @total, ROUND(@total * @rate, 2), N'in_store');
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, tax_rate, tax_amount, line_total)
VALUES (@arepera, @ord, @var, N'Reina Pepiada', 4, @price, 16, ROUND(@total - @total / 1.16, 4), @total);

INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, register_session_id, currency, amount, exchange_rate,
                          amount_ves, amount_order_currency, igtf_rate, igtf_amount, igtf_amount_ves)
SELECT @arepera, @ord, pm.id, @ses, N'USD', 10, @rate, ROUND(10 * @rate, 2), 10, 3, 0.30, ROUND(0.30 * @rate, 2)
  FROM dbo.payment_methods pm WHERE pm.tenant_id = @arepera AND pm.method_type = N'cash' AND pm.currency = N'USD';
INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, register_session_id, currency, amount, exchange_rate,
                          amount_ves, amount_order_currency, reference, payer_bank_code)
SELECT @arepera, @ord, pm.id, @ses, N'VES', ROUND((@total - 10) * @rate, 2), 1,
       ROUND((@total - 10) * @rate, 2), @total - 10, N'00123456', N'0134'
  FROM dbo.payment_methods pm WHERE pm.tenant_id = @arepera AND pm.method_type = N'pago_movil';

DECLARE @nfo int, @pst nvarchar(20), @fid uniqueidentifier, @fo uniqueidentifier;
EXEC dbo.usp_route_order @ord, @nfo OUTPUT;
EXEC dbo.usp_refresh_order_payment @ord, @pst OUTPUT;
SELECT @fo = id FROM dbo.fulfillment_orders WHERE order_id = @ord;
EXEC dbo.usp_fulfill @fo, NULL, NULL, NULL, @fid OUTPUT;

DECLARE @num bigint, @st nvarchar(20), @ps nvarchar(20), @fs nvarchar(20);
SELECT @num = number, @st = status, @ps = payment_status, @fs = fulfillment_status FROM dbo.orders WHERE id = @ord;
DECLARE @on_hand decimal(14,3), @committed decimal(14,3);
SELECT @on_hand = on_hand, @committed = committed FROM dbo.inventory_levels WHERE variant_id = @var;
DECLARE @igtf_ves decimal(20,2), @paid_ref decimal(20,4);
SELECT @igtf_ves = SUM(igtf_amount_ves), @paid_ref = SUM(amount_order_currency) FROM dbo.payments WHERE order_id = @ord;
REVERT;

EXEC tst.assert_eq @S, N'Una orden de despacho para la venta POS', @nfo, 1, 0;
SET @ok = IIF(@num > 0, 1, 0);
EXEC tst.assert @S, N'El correlativo del pedido se asignó solo (number > 0)', @ok;
EXEC tst.assert_str @S, N'Pago mixto => payment_status paid', @ps, N'paid';
EXEC tst.assert_str @S, N'Despacho en el acto => fulfillment_status fulfilled', @fs, N'fulfilled';
EXEC tst.assert_str @S, N'Pedido pagado y despachado => completed', @st, N'completed';
EXEC tst.assert_eq @S, N'Inventario: on_hand baja al despachar (100 -> 96)', @on_hand, 96, 0;
EXEC tst.assert_eq @S, N'Inventario: nada comprometido tras despachar', @committed, 0, 0;
EXEC tst.assert_eq @S, N'Pagos cubren el total del pedido (18)', @paid_ref, 18, 0.005;
EXEC tst.assert_eq @S, N'IGTF 3% de $10 = 0,30 USD = 265,02 Bs', @igtf_ves, 265.02, 0.01;

-- ---------------------------------------------------------------------
PRINT N'== Referencia de Pago Móvil repetida debe fallar';
SET @threw = 0;
BEGIN TRY
  INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate,
                            amount_ves, amount_order_currency, reference)
  SELECT tenant_id, order_id, payment_method_id, currency, 1, 1, 1, 0.001, reference
    FROM dbo.payments WHERE reference = N'00123456';
END TRY
BEGIN CATCH SET @threw = 1; END CATCH
EXEC tst.assert @S, N'Referencia duplicada rechazada (índice único filtrado)', @threw;

PRINT N'== Correlativo de facturas sin huecos';
DECLARE @inv1 bigint, @inv2 bigint;
EXEC dbo.usp_next_document_number @arepera, N'invoice', N'A', @inv1 OUTPUT;
EXEC dbo.usp_next_document_number @arepera, N'invoice', N'A', @inv2 OUTPUT;
SET @x = @inv2 - @inv1;
EXEC tst.assert_eq @S, N'Facturas consecutivas', @x, 1, 0;

PRINT N'== Monedero: vuelto como saldo a favor';
DECLARE @cust uniqueidentifier = (SELECT TOP 1 id FROM dbo.customers WHERE tenant_id = @arepera ORDER BY name);
INSERT INTO dbo.wallet_transactions (tenant_id, customer_id, amount, kind, order_id, description)
VALUES (@arepera, @cust, 0.50, N'change', @ord, N'Vuelto sin sencillo');
DECLARE @wallet decimal(20,4) = (SELECT wallet_balance FROM dbo.customers WHERE id = @cust);
EXEC tst.assert_eq @S, N'Saldo del monedero = 0,50', @wallet, 0.5, 0;

PRINT N'== Eventos (outbox) del pedido';
SELECT @n = COUNT(*) FROM dbo.event_outbox WHERE tenant_id = @arepera AND entity_id = @ord AND topic = N'orders/create';
EXEC tst.assert_eq @S, N'orders/create emitido una vez', @n, 1, 0;
SELECT @n = COUNT(*) FROM dbo.event_outbox WHERE tenant_id = @arepera AND entity_id = @ord AND topic = N'orders/paid';
EXEC tst.assert_eq @S, N'orders/paid emitido', @n, 1, 0;

-- ---------------------------------------------------------------------
PRINT N'== La ferretería usa su tasa personalizada (905,5)';
EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @ferre;
SELECT @a = price_ves FROM dbo.v_channel_catalog WHERE channel = N'online_store' AND slug = N'taladro-1-2';
SELECT @n = COUNT(*) FROM dbo.orders;
REVERT;
EXEC tst.assert_eq @S, N'Taladro 45 USD x 905,5 = 40.747,50 Bs', @a, 40747.5, 0.01;
EXEC tst.assert_eq @S, N'RLS: la ferretería no ve pedidos de la arepera', @n, 0, 0;
GO
