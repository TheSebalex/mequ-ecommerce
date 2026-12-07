-- Prueba de flujo operativo + aislamiento RLS con un rol de aplicación sin privilegios
\set ON_ERROR_STOP 1
\pset footer off
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN CREATE ROLE app_rw NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO app_rw;

SELECT id AS arepera FROM tenants WHERE slug = 'la-arepera' \gset
SELECT id AS ferre   FROM tenants WHERE slug = 'ferre' \gset
UPDATE tenant_settings SET is_special_taxpayer = true WHERE tenant_id = :'arepera';  -- SPE -> IGTF
SELECT set_config('test.ferre', :'ferre', false) \g /dev/null

BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'arepera', true);

\echo '== RLS: el tenant solo ve sus productos y las tasas globales'
SELECT count(*) AS productos_visibles FROM products;
SELECT source, count(*) FROM exchange_rates GROUP BY 1 ORDER BY 1;

\echo '== RLS: insertar en otro tenant debe fallar'
DO $$ BEGIN
  INSERT INTO brands (tenant_id, name, slug)
  VALUES ((SELECT current_setting('test.ferre')::uuid), 'X', 'x');
  RAISE EXCEPTION 'FALLO: RLS permitió escribir en otro tenant';
EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
  RAISE NOTICE 'OK: escritura cruzada bloqueada (%)', SQLERRM;
END $$;

\echo '== Precio en Bs con tasa BCV vigente (883,3963)'
SELECT name, price, exchange_rate, price_ves, available FROM v_channel_catalog WHERE channel = 'online_store' ORDER BY name;

\echo '== Venta POS con pago mixto: $10 efectivo (IGTF 3%) + resto por Pago Móvil'
INSERT INTO registers (tenant_id, location_id, name)
SELECT :'arepera', default_location_id, 'Caja 1' FROM tenant_settings WHERE tenant_id = :'arepera'
RETURNING id AS reg \gset
INSERT INTO register_sessions (tenant_id, register_id, opened_by)
SELECT :'arepera', :'reg', user_id FROM tenant_members WHERE tenant_id = :'arepera' AND is_owner
RETURNING id AS ses \gset

SELECT fn_exchange_rate(:'arepera', 'USD') AS rate \gset
SELECT v.id AS var, v.price FROM product_variants v JOIN products p ON p.id = v.product_id
WHERE p.slug = 'reina-pepiada' \gset

INSERT INTO orders (tenant_id, channel, location_id, register_session_id, status, currency,
                    exchange_rate, subtotal, tax_total, total, total_ves, fulfillment_type)
SELECT :'arepera', 'pos', default_location_id, :'ses', 'confirmed', 'USD', :rate,
       round(4*:price/1.16, 4), round(4*:price - 4*:price/1.16, 4), 4*:price, round(4*:price*:rate, 2), 'in_store'
FROM tenant_settings WHERE tenant_id = :'arepera'
RETURNING id AS ord, number AS ord_number \gset
\echo 'Pedido número (continúa después de los migrados):' :ord_number

INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price,
                         tax_rate, tax_amount, line_total)
VALUES (:'arepera', :'ord', :'var', 'Reina Pepiada', 4, :price, 16, round(4*:price - 4*:price/1.16, 4), 4*:price);

INSERT INTO payments (tenant_id, order_id, payment_method_id, register_session_id, currency, amount,
                      exchange_rate, amount_ves, amount_order_currency, igtf_rate, igtf_amount, igtf_amount_ves)
SELECT :'arepera', :'ord', pm.id, :'ses', 'USD', 10, :rate, round(10*:rate,2), 10, 3, 0.30, round(0.30*:rate,2)
FROM payment_methods pm WHERE pm.tenant_id = :'arepera' AND pm.method_type = 'cash' AND pm.currency = 'USD';

INSERT INTO payments (tenant_id, order_id, payment_method_id, register_session_id, currency, amount,
                      exchange_rate, amount_ves, amount_order_currency, reference, payer_bank_code)
SELECT :'arepera', :'ord', pm.id, :'ses', 'VES', round((4*:price - 10)*:rate, 2), 1,
       round((4*:price - 10)*:rate, 2), 4*:price - 10, '00123456', '0134'
FROM payment_methods pm WHERE pm.tenant_id = :'arepera' AND pm.method_type = 'pago_movil';

-- POS: enruta a la sede de la venta y despacha en el acto (el cliente se lo lleva)
SELECT fn_route_order(:'ord') \g /dev/null
SELECT fn_refresh_order_payment(:'ord') \g /dev/null
SELECT fn_fulfill(id) FROM fulfillment_orders WHERE order_id = :'ord' \g /dev/null
SELECT number, status, payment_status, fulfillment_status FROM orders WHERE id = :'ord';
SELECT on_hand, committed, available FROM inventory_levels WHERE variant_id = :'var';

SELECT o.number, o.total, o.total_ves, sum(p.amount_order_currency) AS pagado_ref,
       sum(p.amount_ves) AS pagado_ves, sum(p.igtf_amount_ves) AS igtf_ves
FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = :'ord' GROUP BY 1,2,3;

\echo '== Referencia de Pago Móvil repetida debe fallar'
DO $$ BEGIN
  INSERT INTO payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate,
                        amount_ves, amount_order_currency, reference)
  SELECT tenant_id, order_id, payment_method_id, currency, 1, 1, 1, 0.001, reference
  FROM payments WHERE reference = '00123456';
  RAISE EXCEPTION 'FALLO: referencia duplicada aceptada';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'OK: referencia duplicada rechazada';
END $$;

\echo '== Factura digital (borrador) con número correlativo'
SELECT fn_next_document_number(:'arepera', 'invoice') AS inv1, fn_next_document_number(:'arepera', 'invoice') AS inv2;

\echo '== Monedero: vuelto como saldo a favor'
INSERT INTO wallet_transactions (tenant_id, customer_id, amount, kind, order_id, description)
SELECT :'arepera', id, 0.50, 'change', :'ord', 'Vuelto sin sencillo' FROM customers LIMIT 1;
SELECT name, wallet_balance FROM customers;
COMMIT;

\echo '== Tenant ferre usa su tasa personalizada (905,5)'
BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'ferre', true);
SELECT name, price, exchange_rate, price_ves FROM v_channel_catalog WHERE channel = 'online_store';
SELECT count(*) AS pedidos_visibles_ferre FROM orders;
COMMIT;
