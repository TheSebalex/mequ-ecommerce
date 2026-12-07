-- Cobro verificado por API bancaria (conciliación). Corre después de 10_operations.sql.
-- Equivale a implementation/tests/test_bank_flow.sql (PostgreSQL).
SET NOCOUNT ON; SET QUOTED_IDENTIFIER ON;
DECLARE @S nvarchar(40) = N'banco';
DECLARE @ok bit, @x decimal(38,8), @txt nvarchar(200);
DECLARE @arepera uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'la-arepera');
DECLARE @ferre   uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'ferre');
DECLARE @mock    uniqueidentifier = (SELECT id FROM dbo.payment_providers WHERE code = N'mock');
DECLARE @n int, @threw bit, @a decimal(38,8), @t1 nvarchar(60), @t2 nvarchar(60), @errno int;
DECLARE @rate decimal(20,8) = dbo.fn_exchange_rate(@arepera, N'USD', SYSDATETIMEOFFSET());
DECLARE @acct uniqueidentifier = NEWID(), @conn uniqueidentifier = NEWID(), @pm uniqueidentifier;
DECLARE @var uniqueidentifier, @ana uniqueidentifier, @luis uniqueidentifier, @loc uniqueidentifier;
SELECT @var = v.id FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id WHERE p.tenant_id = @arepera AND p.slug = N'reina-pepiada';
SELECT @ana = id FROM dbo.customers WHERE tenant_id = @arepera AND document_number = N'12345678';
SELECT @luis = id FROM dbo.customers WHERE tenant_id = @arepera AND document_number = N'15555555';
SELECT @loc = default_location_id FROM dbo.tenant_settings WHERE tenant_id = @arepera;

EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @arepera;

PRINT N'== Alta: cuenta Banesco + conexión API + Pago Móvil verificado por banco';
INSERT INTO dbo.tenant_bank_accounts (id, tenant_id, bank_code, holder_name, holder_rif, account_last4, pago_movil_phone)
VALUES (@acct, @arepera, '0134', N'La Arepera Feliz C.A.', N'J-40123456-7', '9876', N'0414-5550000');
INSERT INTO dbo.bank_connections (id, tenant_id, provider_id, bank_account_id, environment, status, enabled_capabilities, credentials_secret_ref)
VALUES (@conn, @arepera, @mock, @acct, N'sandbox', N'active', N'["p2c_lookup","webhook"]', N'vault://tenants/arepera/banesco');
UPDATE dbo.payment_methods SET verification_mode = N'bank_api', bank_account_id = @acct, bank_connection_id = @conn
 WHERE tenant_id = @arepera AND method_type = N'pago_movil';
SELECT @pm = id FROM dbo.payment_methods WHERE tenant_id = @arepera AND method_type = N'pago_movil';

SET @threw = 0;
BEGIN TRY UPDATE dbo.payment_methods SET bank_connection_id = NULL WHERE id = @pm; END TRY
BEGIN CATCH SET @threw = 1; END CATCH
EXEC tst.assert @S, N'No se puede verificar por API sin conexión (ck_pm_bank_api)', @threw;

-- Pedidos web A (Ana) y B (Luis): mismo monto, para probar la desambiguación
DECLARE @ord_a uniqueidentifier = NEWID(), @ord_b uniqueidentifier = NEWID(), @nfo int;
DECLARE @stock_antes decimal(14,3) = (SELECT on_hand FROM dbo.inventory_levels WHERE variant_id = @var);
INSERT INTO dbo.orders (id, tenant_id, channel, customer_id, currency, exchange_rate, subtotal, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (@ord_a, @arepera, N'online_store', @ana,  N'USD', @rate, 9, 9, ROUND(9 * @rate, 2), N'pickup', @loc),
       (@ord_b, @arepera, N'online_store', @luis, N'USD', @rate, 9, 9, ROUND(9 * @rate, 2), N'pickup', @loc);
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (@arepera, @ord_a, @var, N'Reina Pepiada', 2, 4.5, 9), (@arepera, @ord_b, @var, N'Reina Pepiada', 2, 4.5, 9);
EXEC dbo.usp_route_order @ord_a, @nfo OUTPUT;
EXEC dbo.usp_route_order @ord_b, @nfo OUTPUT;

DECLARE @monto decimal(20,4) = ROUND(9 * @rate, 2);
DECLARE @int_a uniqueidentifier = NEWID(), @int_b uniqueidentifier = NEWID();
INSERT INTO dbo.payment_intents (id, tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, tolerance,
       payer_document, payer_phone, payer_bank_code, declared_reference, expires_at)
VALUES (@int_a, @arepera, @ord_a, @pm, @conn, N'p2c', N'VES', @monto, 9, 1, 0.01,
        N'V-12345678', N'0414-1234567', '0102', N'4521', DATEADD(minute, 30, SYSDATETIMEOFFSET()));
INSERT INTO dbo.payment_intents (id, tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, tolerance, payer_phone, expires_at)
VALUES (@int_b, @arepera, @ord_b, @pm, @conn, N'p2c', N'VES', @monto, 9, 1, 0.01,
        N'0424-7654321', DATEADD(minute, 30, SYSDATETIMEOFFSET()));

DECLARE @committed decimal(14,3), @hold nvarchar(30), @fo_status nvarchar(20);
SELECT @committed = committed FROM dbo.inventory_levels WHERE variant_id = @var;
SELECT @hold = hold_reason, @fo_status = status FROM dbo.fulfillment_orders WHERE order_id = @ord_a;
EXEC tst.assert_eq @S, N'Dos pedidos web comprometen 4 unidades (con vencimiento)', @committed, 4, 0;
SET @txt = CONCAT(@fo_status, N'/', @hold);
EXEC tst.assert_str @S, N'Despacho en espera de pago', @txt, N'on_hold/awaiting_payment';

PRINT N'== Webhook del banco (el mismo aviso repetido debe ignorarse)';
INSERT INTO dbo.bank_webhook_events (tenant_id, provider_id, bank_connection_id, provider_event_id, signature_valid, payload)
VALUES (@arepera, @mock, @conn, N'evt-001', 1, N'{"type":"credit"}');
SET @threw = 0;
BEGIN TRY
  INSERT INTO dbo.bank_webhook_events (tenant_id, provider_id, provider_event_id, signature_valid, payload)
  VALUES (@arepera, @mock, N'evt-001', 1, N'{}');
END TRY
BEGIN CATCH SET @threw = 1; END CATCH
EXEC tst.assert @S, N'Webhook duplicado rechazado (idempotencia)', @threw;

DECLARE @tx1 uniqueidentifier = NEWID();
INSERT INTO dbo.bank_transactions (id, tenant_id, bank_connection_id, bank_account_id, provider_tx_id, source, tx_type,
       amount, reference, payer_document, payer_phone, payer_bank_code, booked_at)
VALUES (@tx1, @arepera, @conn, @acct, N'BNS-0001', N'webhook', N'pago_movil', @monto,
        N'0012344521', N'12345678', N'584141234567', '0102', SYSDATETIMEOFFSET());

PRINT N'== Candidatos para el crédito (A debe ganar con amplio margen sobre B)';
DECLARE @top uniqueidentifier, @score_a int, @score_b int;
SELECT TOP 1 @top = intent_id FROM dbo.fn_bank_tx_candidates(@tx1) ORDER BY score DESC, created_at;
SELECT @score_a = score FROM dbo.fn_bank_tx_candidates(@tx1) WHERE intent_id = @int_a;
SELECT @score_b = score FROM dbo.fn_bank_tx_candidates(@tx1) WHERE intent_id = @int_b;
SET @ok = IIF(@top = @int_a, 1, 0);
EXEC tst.assert @S, N'El candidato principal es el pedido de Ana', @ok;
EXEC tst.assert_eq @S, N'Puntaje A = 135 (monto 50 + ref 40 + tel 20 + ced 20 + banco 5)', @score_a, 135, 0;
SET @ok = IIF(@score_a - @score_b >= 20, 1, 0);
EXEC tst.assert @S, N'Margen A-B >= 20', @ok;

DECLARE @pay_a uniqueidentifier;
EXEC dbo.usp_confirm_payment_intent @int_a, @tx1, NULL, @pay_a OUTPUT;
DECLARE @ps nvarchar(20), @os nvarchar(20), @vsrc nvarchar(10), @ms nvarchar(12), @fo_a uniqueidentifier, @fid uniqueidentifier;
SELECT @ps = payment_status, @os = status FROM dbo.orders WHERE id = @ord_a;
SELECT @vsrc = p.verification_source, @ms = bt.match_status FROM dbo.payments p JOIN dbo.bank_transactions bt ON bt.id = p.bank_transaction_id WHERE p.id = @pay_a;
SELECT @fo_a = id, @fo_status = status, @hold = hold_reason FROM dbo.fulfillment_orders WHERE order_id = @ord_a;
EXEC tst.assert_str @S, N'Pedido A pagado por el banco', @ps, N'paid';
EXEC tst.assert_str @S, N'Pedido A confirmado', @os, N'confirmed';
EXEC tst.assert_str @S, N'Pago verificado por bank_api', @vsrc, N'bank_api';
EXEC tst.assert_str @S, N'Crédito marcado matched', @ms, N'matched';
SET @txt = CONCAT(@fo_status, N'/', COALESCE(@hold, N'-'));
EXEC tst.assert_str @S, N'Despacho A liberado (open, sin hold)', @txt, N'open/-';

PRINT N'== Ana retira en tienda: recién ahí baja el on_hand';
UPDATE dbo.fulfillment_orders SET status = N'ready_for_pickup', ready_at = SYSDATETIMEOFFSET() WHERE id = @fo_a;
EXEC dbo.usp_fulfill @fo_a, NULL, NULL, NULL, @fid OUTPUT;
DECLARE @on_hand decimal(14,3);
SELECT @on_hand = on_hand FROM dbo.inventory_levels WHERE variant_id = @var;
SET @x = @stock_antes - 2;
EXEC tst.assert_eq @S, N'on_hand baja recién al retirar', @on_hand, @x, 0;
SELECT @os = status FROM dbo.orders WHERE id = @ord_a;
EXEC tst.assert_str @S, N'Pedido A completado', @os, N'completed';

PRINT N'== El mismo crédito no puede pagar otro pedido';
SET @threw = 0; SET @errno = NULL;
BEGIN TRY
  DECLARE @dummy uniqueidentifier;
  EXEC dbo.usp_confirm_payment_intent @int_b, @tx1, NULL, @dummy OUTPUT;
END TRY
BEGIN CATCH SET @threw = 1; SET @errno = ERROR_NUMBER(); IF XACT_STATE() <> 0 ROLLBACK; END CATCH
SET @ok = IIF(@threw = 1 AND @errno = 50010, 1, 0);
EXEC tst.assert @S, N'Crédito reutilizado rechazado (50010)', @ok;

PRINT N'== B paga de más: excedente va al saldo a favor de Luis';
DECLARE @tx2 uniqueidentifier = NEWID(), @pay_b uniqueidentifier;
INSERT INTO dbo.bank_transactions (id, tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, payer_phone, booked_at)
VALUES (@tx2, @arepera, @conn, N'BNS-0002', N'lookup', N'pago_movil', ROUND(@monto + 50, 2), N'009988', N'04247654321', SYSDATETIMEOFFSET());
SELECT @n = score FROM dbo.fn_bank_tx_candidates(@tx2) WHERE intent_id = @int_b;
EXEC tst.assert_eq @S, N'Puntaje B (sobrepago 25 + teléfono 20) = 45', @n, 45, 0;
EXEC dbo.usp_confirm_payment_intent @int_b, @tx2, NULL, @pay_b OUTPUT;
DECLARE @intent_status nvarchar(20), @wallet decimal(20,4), @expect_excess decimal(20,4);
SELECT @ps = payment_status FROM dbo.orders WHERE id = @ord_b;
SELECT @intent_status = status FROM dbo.payment_intents WHERE id = @int_b;
SELECT @wallet = wallet_balance FROM dbo.customers WHERE id = @luis;
SET @expect_excess = ROUND(9 * ROUND(@monto + 50, 2) / @monto, 4) - 9;
EXEC tst.assert_str @S, N'Pedido B pagado', @ps, N'paid';
EXEC tst.assert_str @S, N'Intención B exitosa', @intent_status, N'succeeded';
EXEC tst.assert_eq @S, N'El excedente quedó como saldo a favor de Luis', @wallet, @expect_excess, 0.0001;

PRINT N'== Pedido C paga de menos: queda parcial';
DECLARE @ord_c uniqueidentifier = NEWID(), @int_c uniqueidentifier = NEWID(), @tx3 uniqueidentifier = NEWID(), @pay_c uniqueidentifier;
INSERT INTO dbo.orders (id, tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (@ord_c, @arepera, N'whatsapp', N'USD', @rate, 20, ROUND(20 * @rate, 2));
INSERT INTO dbo.payment_intents (id, tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, declared_reference, expires_at)
VALUES (@int_c, @arepera, @ord_c, @pm, @conn, N'p2c', N'VES', ROUND(20 * @rate, 2), 20, 1, N'7777', DATEADD(minute, 30, SYSDATETIMEOFFSET()));
INSERT INTO dbo.bank_transactions (id, tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, booked_at)
VALUES (@tx3, @arepera, @conn, N'BNS-0003', N'statement', N'pago_movil', 5000, N'1117777', SYSDATETIMEOFFSET());
EXEC dbo.usp_confirm_payment_intent @int_c, @tx3, NULL, @pay_c OUTPUT;
SELECT @ps = payment_status FROM dbo.orders WHERE id = @ord_c;
SELECT @intent_status = status FROM dbo.payment_intents WHERE id = @int_c;
SELECT @a = amount_order_currency FROM dbo.payments WHERE id = @pay_c;
EXEC tst.assert_str @S, N'Pedido C parcial', @ps, N'partial';
EXEC tst.assert_str @S, N'Intención C underpaid', @intent_status, N'underpaid';
EXEC tst.assert_eq @S, N'Cubrió 20 x 5000 / (20 x tasa) USD', @a, 5.6597, 0.001;

PRINT N'== Crédito sin pedido -> bandeja de no conciliados';
INSERT INTO dbo.bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, booked_at)
VALUES (@arepera, @conn, N'BNS-0004', N'statement', N'transfer', 1234.56, N'555000', SYSDATETIMEOFFSET());
SELECT @n = COUNT(*) FROM dbo.v_bank_unmatched_credits WHERE reference = N'555000';
EXEC tst.assert_eq @S, N'El crédito huérfano aparece en v_bank_unmatched_credits', @n, 1, 0;

PRINT N'== Pagos confirmados sin respaldo bancario (el Pago Móvil del POS)';
SELECT @n = COUNT(*) FROM dbo.v_payments_without_bank_evidence WHERE reference = N'00123456';
EXEC tst.assert_eq @S, N'El Pago Móvil del POS figura sin respaldo bancario', @n, 1, 0;

PRINT N'== Auto-conciliación: ganador claro se confirma solo; empate queda en revisión';
DECLARE @ord_e uniqueidentifier = NEWID(), @tx5 uniqueidentifier = NEWID(), @res nvarchar(12);
INSERT INTO dbo.orders (id, tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (@ord_e, @arepera, N'online_store', N'USD', @rate, 3, ROUND(3 * @rate, 2));
INSERT INTO dbo.payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, payer_phone, declared_reference, expires_at)
VALUES (@arepera, @ord_e, @pm, @conn, N'p2c', N'VES', ROUND(3 * @rate, 2), 3, 1, N'04161112233', N'8080', DATEADD(minute, 30, SYSDATETIMEOFFSET()));
INSERT INTO dbo.bank_transactions (id, tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, payer_phone, booked_at)
VALUES (@tx5, @arepera, @conn, N'BNS-0005', N'webhook', N'pago_movil', ROUND(3 * @rate, 2), N'00008080', N'04161112233', SYSDATETIMEOFFSET());
EXEC dbo.usp_auto_match_bank_tx @tx5, 60, 20, @res OUTPUT;
SELECT @ps = payment_status FROM dbo.orders WHERE id = @ord_e;
EXEC tst.assert_str @S, N'Ganador claro => matched', @res, N'matched';
EXEC tst.assert_str @S, N'Pedido E pagado automáticamente', @ps, N'paid';

DECLARE @tx6 uniqueidentifier = NEWID();
INSERT INTO dbo.orders (tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (@arepera, N'online_store', N'USD', @rate, 2, ROUND(2 * @rate, 2)), (@arepera, N'online_store', N'USD', @rate, 2, ROUND(2 * @rate, 2));
INSERT INTO dbo.payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, expires_at)
SELECT @arepera, id, @pm, @conn, N'p2c', N'VES', ROUND(2 * @rate, 2), 2, 1, DATEADD(minute, 30, SYSDATETIMEOFFSET())
  FROM dbo.orders WHERE total = 2 AND tenant_id = @arepera;
INSERT INTO dbo.bank_transactions (id, tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, booked_at)
VALUES (@tx6, @arepera, @conn, N'BNS-0006', N'statement', N'pago_movil', ROUND(2 * @rate, 2), SYSDATETIMEOFFSET());
EXEC dbo.usp_auto_match_bank_tx @tx6, 60, 20, @res OUTPUT;
SELECT @n = COUNT(*) FROM dbo.payment_intents WHERE amount_order_currency = 2 AND status = N'needs_review';
EXEC tst.assert_str @S, N'Empate => ambiguous', @res, N'ambiguous';
EXEC tst.assert_eq @S, N'Ambas intenciones quedan en needs_review', @n, 2, 0;

PRINT N'== Vencimiento: intención sin pago libera su reserva';
DECLARE @ord_d uniqueidentifier = NEWID(), @comp_antes decimal(14,3), @comp_despues decimal(14,3), @released int;
INSERT INTO dbo.orders (id, tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (@ord_d, @arepera, N'online_store', N'USD', @rate, 4.5, ROUND(4.5 * @rate, 2), N'pickup', @loc);
INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (@arepera, @ord_d, @var, N'Reina Pepiada', 1, 4.5, 4.5);
EXEC dbo.usp_route_order @ord_d, @nfo OUTPUT;
UPDATE dbo.inventory_commitments SET expires_at = DATEADD(minute, -1, SYSDATETIMEOFFSET()) WHERE order_id = @ord_d;
INSERT INTO dbo.payment_intents (tenant_id, order_id, payment_method_id, flow, currency, expected_amount,
       amount_order_currency, exchange_rate, expires_at, created_at)
VALUES (@arepera, @ord_d, @pm, N'p2c', N'VES', ROUND(4.5 * @rate, 2), 4.5, 1, DATEADD(minute, -1, SYSDATETIMEOFFSET()), DATEADD(minute, -31, SYSDATETIMEOFFSET()));
SELECT @comp_antes = committed FROM dbo.inventory_levels WHERE variant_id = @var;
EXEC dbo.usp_expire_payment_intents 0, @released OUTPUT;
SELECT @comp_despues = committed FROM dbo.inventory_levels WHERE variant_id = @var;
SELECT @fo_status = status, @hold = hold_reason FROM dbo.fulfillment_orders WHERE order_id = @ord_d;
EXEC tst.assert_eq @S, N'Se liberó 1 reserva', @released, 1, 0;
SET @x = @comp_antes - @comp_despues;
EXEC tst.assert_eq @S, N'Comprometido baja en 1', @x, 1, 0;
SET @txt = CONCAT(@fo_status, N'/', @hold);
EXEC tst.assert_str @S, N'Despacho D en espera: payment_expired', @txt, N'on_hold/payment_expired';
REVERT;

PRINT N'== RLS: el otro comercio no ve movimientos bancarios ni webhooks ajenos';
EXECUTE AS USER = 'app_rw';
EXEC sp_set_session_context N'tenant_id', @ferre;
SELECT @n = (SELECT COUNT(*) FROM dbo.bank_transactions) + (SELECT COUNT(*) FROM dbo.bank_webhook_events);
REVERT;
EXEC tst.assert_eq @S, N'La ferretería no ve movimientos ni webhooks de la arepera', @n, 0, 0;
GO
