-- Flujo de cobro verificado por API bancaria (correr después de test_operations.sql)
\set ON_ERROR_STOP 1
\pset footer off
SELECT id AS arepera FROM tenants WHERE slug = 'la-arepera' \gset
SELECT id AS ferre   FROM tenants WHERE slug = 'ferre' \gset
SELECT id AS mock FROM payment_providers WHERE code = 'mock' \gset

BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'arepera', true) \g /dev/null

\echo '== Alta: cuenta Banesco + conexión API + Pago Móvil verificado por banco'
INSERT INTO tenant_bank_accounts (tenant_id, bank_code, holder_name, holder_rif, account_last4, pago_movil_phone)
VALUES (:'arepera', '0134', 'La Arepera Feliz C.A.', 'J-40123456-7', '9876', '0414-5550000')
RETURNING id AS acct \gset
INSERT INTO bank_connections (tenant_id, provider_id, bank_account_id, environment, status,
                              enabled_capabilities, credentials_secret_ref)
VALUES (:'arepera', :'mock', :'acct', 'sandbox', 'active', '{p2c_lookup,webhook}', 'vault://tenants/arepera/banesco')
RETURNING id AS conn \gset
UPDATE payment_methods SET verification_mode = 'bank_api', bank_account_id = :'acct', bank_connection_id = :'conn'
WHERE tenant_id = :'arepera' AND method_type = 'pago_movil' RETURNING id AS pm \gset

DO $$ BEGIN
  UPDATE payment_methods SET bank_connection_id = NULL WHERE method_type = 'pago_movil';
  RAISE EXCEPTION 'FALLO: bank_api sin conexión aceptado';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK: no se puede verificar por API sin conexión';
END $$;

SELECT fn_exchange_rate(:'arepera', 'USD') AS rate \gset
SELECT v.id AS var FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'reina-pepiada' \gset
SELECT id AS ana FROM customers WHERE document_number = '12345678' \gset
SELECT id AS luis FROM customers WHERE document_number = '15555555' \gset
SELECT default_location_id AS loc FROM tenant_settings WHERE tenant_id = :'arepera' \gset
SELECT on_hand AS stock_antes FROM inventory_levels WHERE variant_id = :'var' \gset

-- Pedido web A (Ana) y B (Luis): mismo monto, para probar la desambiguación
INSERT INTO orders (tenant_id, channel, customer_id, currency, exchange_rate, subtotal, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (:'arepera','online_store', :'ana',  'USD', :rate, 9, 9, round(9*:rate,2), 'pickup', :'loc') RETURNING id AS ord_a \gset
INSERT INTO orders (tenant_id, channel, customer_id, currency, exchange_rate, subtotal, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (:'arepera','online_store', :'luis', 'USD', :rate, 9, 9, round(9*:rate,2), 'pickup', :'loc') RETURNING id AS ord_b \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (:'arepera', :'ord_a', :'var', 'Reina Pepiada', 2, 4.5, 9), (:'arepera', :'ord_b', :'var', 'Reina Pepiada', 2, 4.5, 9);
-- Enrutamiento: retiro en tienda, stock comprometido con vencimiento, despacho en espera de pago
SELECT fn_route_order(:'ord_a') \g /dev/null
SELECT fn_route_order(:'ord_b') \g /dev/null

INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, tolerance,
       payer_document, payer_phone, payer_bank_code, declared_reference, expires_at)
VALUES (:'arepera', :'ord_a', :'pm', :'conn', 'p2c', 'VES', round(9*:rate,2), 9, 1, 0.01,
        'V-12345678', '0414-1234567', '0102', '4521', now() + interval '30 min')
RETURNING id AS int_a, expected_amount AS monto \gset
INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, tolerance, payer_phone, expires_at)
VALUES (:'arepera', :'ord_b', :'pm', :'conn', 'p2c', 'VES', round(9*:rate,2), 9, 1, 0.01,
        '0424-7654321', now() + interval '30 min')
RETURNING id AS int_b \gset
SELECT on_hand, committed, available FROM inventory_levels WHERE variant_id = :'var';
SELECT status, hold_reason FROM fulfillment_orders WHERE order_id = :'ord_a';

\echo '== Webhook del banco (y el mismo aviso repetido debe ignorarse)'
INSERT INTO bank_webhook_events (tenant_id, provider_id, bank_connection_id, provider_event_id, signature_valid, payload)
VALUES (:'arepera', :'mock', :'conn', 'evt-001', true, '{"type":"credit"}');
DO $$ BEGIN
  INSERT INTO bank_webhook_events (tenant_id, provider_id, provider_event_id, signature_valid, payload)
  SELECT tenant_id, provider_id, 'evt-001', true, '{}' FROM bank_webhook_events LIMIT 1;
  RAISE EXCEPTION 'FALLO: webhook duplicado aceptado';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'OK: webhook duplicado ignorado (idempotencia)';
END $$;

INSERT INTO bank_transactions (tenant_id, bank_connection_id, bank_account_id, provider_tx_id, source, tx_type,
       amount, reference, payer_document, payer_phone, payer_bank_code, booked_at)
VALUES (:'arepera', :'conn', :'acct', 'BNS-0001', 'webhook', 'pago_movil', :monto,
        '0012344521', '12345678', '584141234567', '0102', now())
RETURNING id AS tx1 \gset

\echo '== Candidatos para el crédito (A debe ganar con amplio margen sobre B)'
SELECT CASE WHEN intent_id = :'int_a' THEN 'A (Ana)' ELSE 'B (Luis)' END AS intent, score, reasons
FROM fn_bank_tx_candidates(:'tx1');

SELECT fn_confirm_payment_intent(:'int_a', :'tx1') AS pago_a \gset
SELECT number, status, payment_status FROM orders WHERE id = :'ord_a';
SELECT p.amount, p.amount_order_currency, p.verification_source, p.reference, bt.match_status
FROM payments p JOIN bank_transactions bt ON bt.id = p.bank_transaction_id WHERE p.id = :'pago_a';
SELECT status AS despacho_a, hold_reason FROM fulfillment_orders WHERE order_id = :'ord_a';
\echo '== Ana retira en tienda: recién ahí baja el on_hand'
UPDATE fulfillment_orders SET status = 'ready_for_pickup', ready_at = now() WHERE order_id = :'ord_a';
SELECT fn_fulfill(id) FROM fulfillment_orders WHERE order_id = :'ord_a' \g /dev/null
SELECT :stock_antes AS stock_antes, on_hand AS stock_despues, committed FROM inventory_levels WHERE variant_id = :'var';
SELECT status, payment_status, fulfillment_status FROM orders WHERE id = :'ord_a';

\echo '== El mismo crédito no puede pagar otro pedido'
DO $$ BEGIN
  PERFORM fn_confirm_payment_intent(
    (SELECT id FROM payment_intents WHERE payer_phone = '0424-7654321'),
    (SELECT id FROM bank_transactions WHERE provider_tx_id = 'BNS-0001'));
  RAISE EXCEPTION 'FALLO: crédito reutilizado';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'OK: %', SQLERRM;
END $$;

\echo '== B paga de más: excedente va al saldo a favor de Luis'
INSERT INTO bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount,
       reference, payer_phone, booked_at)
VALUES (:'arepera', :'conn', 'BNS-0002', 'lookup', 'pago_movil', round(:monto + 50, 2), '009988', '04247654321', now())
RETURNING id AS tx2 \gset
SELECT score, reasons FROM fn_bank_tx_candidates(:'tx2') WHERE intent_id = :'int_b';
SELECT fn_confirm_payment_intent(:'int_b', :'tx2') \g /dev/null
SELECT o.payment_status, pi.status AS intent, c.name, c.wallet_balance
FROM orders o JOIN payment_intents pi ON pi.order_id = o.id JOIN customers c ON c.id = o.customer_id WHERE o.id = :'ord_b';

\echo '== Pedido C paga de menos: queda parcial'
INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (:'arepera','whatsapp','USD', :rate, 20, round(20*:rate,2)) RETURNING id AS ord_c \gset
INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, declared_reference, expires_at)
VALUES (:'arepera', :'ord_c', :'pm', :'conn', 'p2c', 'VES', round(20*:rate,2), 20, 1, '7777', now() + interval '30 min')
RETURNING id AS int_c \gset
INSERT INTO bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, booked_at)
VALUES (:'arepera', :'conn', 'BNS-0003', 'statement', 'pago_movil', 5000, '1117777', now()) RETURNING id AS tx3 \gset
SELECT fn_confirm_payment_intent(:'int_c', :'tx3') \g /dev/null
SELECT o.payment_status, pi.status AS intent, round(p.amount_order_currency, 2) AS cubierto_usd
FROM orders o JOIN payment_intents pi ON pi.order_id = o.id JOIN payments p ON p.payment_intent_id = pi.id WHERE o.id = :'ord_c';

\echo '== Crédito sin pedido -> bandeja de no conciliados'
INSERT INTO bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, booked_at)
VALUES (:'arepera', :'conn', 'BNS-0004', 'statement', 'transfer', 1234.56, '555000', now());
SELECT amount, reference, match_status FROM v_bank_unmatched_credits;

\echo '== Pagos confirmados sin respaldo bancario (el Pago Móvil del POS de la prueba anterior)'
SELECT payment_method, reference, verification_source FROM v_payments_without_bank_evidence;

\echo '== Auto-conciliación: ganador claro se confirma solo; empate queda en revisión'
INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (:'arepera','online_store','USD', :rate, 3, round(3*:rate,2)) RETURNING id AS ord_e \gset
INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, payer_phone, declared_reference, expires_at)
VALUES (:'arepera', :'ord_e', :'pm', :'conn', 'p2c', 'VES', round(3*:rate,2), 3, 1, '04161112233', '8080', now() + interval '30 min');
INSERT INTO bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, reference, payer_phone, booked_at)
VALUES (:'arepera', :'conn', 'BNS-0005', 'webhook', 'pago_movil', round(3*:rate,2), '00008080', '04161112233', now())
RETURNING id AS tx5 \gset
SELECT fn_auto_match_bank_tx(:'tx5') AS resultado_claro;
SELECT payment_status AS pedido_e FROM orders WHERE id = :'ord_e';

INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves)
VALUES (:'arepera','online_store','USD', :rate, 2, round(2*:rate,2)), (:'arepera','online_store','USD', :rate, 2, round(2*:rate,2));
INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, bank_connection_id, flow, currency,
       expected_amount, amount_order_currency, exchange_rate, expires_at)
SELECT :'arepera', id, :'pm', :'conn', 'p2c', 'VES', round(2*:rate,2), 2, 1, now() + interval '30 min'
FROM orders WHERE total = 2 AND tenant_id = :'arepera';
INSERT INTO bank_transactions (tenant_id, bank_connection_id, provider_tx_id, source, tx_type, amount, booked_at)
VALUES (:'arepera', :'conn', 'BNS-0006', 'statement', 'pago_movil', round(2*:rate,2), now()) RETURNING id AS tx6 \gset
SELECT fn_auto_match_bank_tx(:'tx6') AS resultado_empate;
SELECT status, count(*) FROM payment_intents WHERE amount_order_currency = 2 GROUP BY 1;

\echo '== Vencimiento: intención sin pago libera su reserva'
INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (:'arepera','online_store','USD', :rate, 4.5, round(4.5*:rate,2), 'pickup', :'loc') RETURNING id AS ord_d \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (:'arepera', :'ord_d', :'var', 'Reina Pepiada', 1, 4.5, 4.5);
SELECT fn_route_order(:'ord_d') \g /dev/null
UPDATE inventory_commitments SET expires_at = now() - interval '1 min' WHERE order_id = :'ord_d';
INSERT INTO payment_intents (tenant_id, order_id, payment_method_id, flow, currency, expected_amount,
       amount_order_currency, exchange_rate, expires_at, created_at)
VALUES (:'arepera', :'ord_d', :'pm', 'p2c', 'VES', round(4.5*:rate,2), 4.5, 1, now() - interval '1 min', now() - interval '31 min');
SELECT committed AS comprometido_antes FROM inventory_levels WHERE variant_id = :'var';
SELECT fn_expire_payment_intents() AS compromisos_liberados;
SELECT committed AS comprometido_despues FROM inventory_levels WHERE variant_id = :'var';
SELECT status, hold_reason FROM fulfillment_orders WHERE order_id = :'ord_d';
COMMIT;

\echo '== RLS: el otro comercio no ve movimientos bancarios ni webhooks ajenos'
BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'ferre', true) \g /dev/null
SELECT (SELECT count(*) FROM bank_transactions) AS tx_visibles,
       (SELECT count(*) FROM bank_webhook_events) AS webhooks_visibles,
       (SELECT count(*) FROM page_views WHERE tenant_id IS NULL) AS page_views_globales;
COMMIT;
