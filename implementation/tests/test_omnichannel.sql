-- Omnicanal estilo Shopify en un comercio con depósito + 2 tiendas
-- (correr después de test_operations.sql y test_bank_flow.sql)
\set ON_ERROR_STOP 1
\pset footer off
SELECT id AS ferre FROM tenants WHERE slug = 'ferre' \gset
SELECT id AS arepera FROM tenants WHERE slug = 'la-arepera' \gset

BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'ferre', true) \g /dev/null
SELECT fn_exchange_rate(:'ferre', 'USD') AS rate \gset

\echo '== Sedes: depósito que envía, tienda principal y tienda con delivery y retiro'
SELECT id AS principal FROM locations WHERE tenant_id = :'ferre' AND code = 'PRINCIPAL' \gset
UPDATE locations SET ships_orders = true, routing_priority = 100, latitude = 10.4806, longitude = -66.9036
 WHERE id = :'principal';
INSERT INTO locations (tenant_id, code, name, kind, sells_in_person, ships_orders, local_delivery, is_pickup_point,
                       routing_priority, latitude, longitude)
VALUES (:'ferre', 'DEP', 'Depósito Valencia', 'warehouse', false, true, false, false, 10, 10.1620, -68.0077)
RETURNING id AS dep \gset
INSERT INTO locations (tenant_id, code, name, kind, sells_in_person, ships_orders, local_delivery, is_pickup_point,
                       routing_priority, latitude, longitude)
VALUES (:'ferre', 'CHA', 'Tienda Chacao', 'store', true, false, true, true, 50, 10.4961, -66.8530)
RETURNING id AS cha \gset
SELECT name, kind, ships_orders, local_delivery, is_pickup_point, routing_priority FROM locations
WHERE tenant_id = :'ferre' ORDER BY routing_priority;

\echo '== Catálogo: un solo producto publicado en tienda online y POS'
SELECT v.id AS taladro FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'taladro-1-2' \gset
INSERT INTO products (tenant_id, name, slug, track_inventory) VALUES (:'ferre', 'Tornillos 1" caja x100', 'tornillos-1', true)
RETURNING id AS p_torn \gset
INSERT INTO product_variants (tenant_id, product_id, sku, price, is_default) VALUES (:'ferre', :'p_torn', 'TOR-100', 3, true)
RETURNING id AS torn \gset
INSERT INTO products (tenant_id, name, slug, track_inventory) VALUES (:'ferre', 'Cinta métrica 5 m', 'cinta-5m', true)
RETURNING id AS p_cinta \gset
INSERT INTO product_variants (tenant_id, product_id, sku, price, is_default) VALUES (:'ferre', :'p_cinta', 'CIN-5', 6, true)
RETURNING id AS cinta \gset
INSERT INTO product_publications (tenant_id, product_id, channel_id)
SELECT :'ferre', p.id, sc.id FROM products p CROSS JOIN sales_channels sc
WHERE p.id IN (:'p_torn', :'p_cinta') AND sc.tenant_id = :'ferre' AND sc.code IN ('online_store','pos');

INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity) VALUES
  (:'ferre', :'torn', :'dep', 'initial', 50), (:'ferre', :'torn', :'cha', 'initial', 5),
  (:'ferre', :'taladro', :'dep', 'initial', 20), (:'ferre', :'cinta', :'principal', 'initial', 3);
SELECT location, product, on_hand, available FROM v_inventory WHERE tenant_id = :'ferre' ORDER BY location, product;

SELECT id AS pm_bs FROM payment_methods WHERE tenant_id = :'ferre' AND name = 'Efectivo Bs' \gset
INSERT INTO customers (tenant_id, document_type, document_number, name, customer_kind, payment_terms_days, credit_limit)
VALUES (:'ferre', 'J', '298765432', 'Construcciones Ávila C.A.', 'company', 30, 5000) RETURNING id AS empresa \gset
INSERT INTO customers (tenant_id, document_type, document_number, name) VALUES (:'ferre', 'V', '20111222', 'María Gómez')
RETURNING id AS maria \gset

\echo ''
\echo '== 1. Pedido online con envío a Valencia: una sola sede cubre todo -> Depósito'
INSERT INTO orders (tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type, shipping_address)
VALUES (:'ferre', 'online_store', :'maria', 'USD', :rate, 120, round(120*:rate,2), 'shipping',
        '{"city":"Valencia","latitude":10.16,"longitude":-68.0}') RETURNING id AS o1 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total) VALUES
  (:'ferre', :'o1', :'taladro', 'Taladro 1/2"', 2, 45, 90), (:'ferre', :'o1', :'torn', 'Tornillos', 10, 3, 30);
SELECT fn_route_order(:'o1') AS ordenes_de_despacho;
SELECT l.name AS sede, fo.status, fo.hold_reason FROM fulfillment_orders fo JOIN locations l ON l.id = fo.assigned_location_id WHERE fo.order_id = :'o1';
INSERT INTO payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (:'ferre', :'o1', :'pm_bs', 'VES', round(120*:rate,2), 1, round(120*:rate,2), 120);
SELECT fn_refresh_order_payment(:'o1') AS pago;
SELECT fn_fulfill(id, 'MRW', 'MRW-778899') FROM fulfillment_orders WHERE order_id = :'o1' \g /dev/null
SELECT number, status, payment_status, fulfillment_status FROM orders WHERE id = :'o1';
SELECT product, on_hand, committed, available FROM v_inventory WHERE location_id = :'dep' ORDER BY product;

\echo ''
\echo '== 2. Ninguna sede tiene todo: tornillos (solo depósito) + cinta (solo principal) -> se divide'
INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type)
VALUES (:'ferre', 'online_store', 'USD', :rate, 15, round(15*:rate,2), 'shipping') RETURNING id AS o2 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total) VALUES
  (:'ferre', :'o2', :'torn', 'Tornillos', 3, 3, 9), (:'ferre', :'o2', :'cinta', 'Cinta métrica', 1, 6, 6);
SELECT fn_route_order(:'o2') AS ordenes_de_despacho;
SELECT l.name AS sede, fol.quantity, oi.product_name FROM fulfillment_orders fo
JOIN locations l ON l.id = fo.assigned_location_id
JOIN fulfillment_order_lines fol ON fol.fulfillment_order_id = fo.id
JOIN order_items oi ON oi.id = fol.order_item_id WHERE fo.order_id = :'o2' ORDER BY l.name;

\echo ''
\echo '== 3. Compra online, retiro en Tienda Chacao sin stock -> traslado desde el depósito'
INSERT INTO orders (tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type, pickup_location_id)
VALUES (:'ferre', 'online_store', :'maria', 'USD', :rate, 90, round(90*:rate,2), 'pickup', :'cha') RETURNING id AS o3 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (:'ferre', :'o3', :'taladro', 'Taladro 1/2"', 2, 45, 90);
SELECT fn_route_order(:'o3') \g /dev/null
SELECT status, hold_reason FROM fulfillment_orders WHERE order_id = :'o3';
INSERT INTO stock_transfers (tenant_id, number, origin_id, destination_id, reason, order_id)
VALUES (:'ferre', 'TR-0001', :'dep', :'cha', 'pickup_order', :'o3') RETURNING id AS tr \gset
INSERT INTO stock_transfer_lines (tenant_id, transfer_id, variant_id, quantity) VALUES (:'ferre', :'tr', :'taladro', 2);
SELECT fn_ship_transfer(:'tr') \g /dev/null
SELECT location, product, on_hand, committed, available, incoming FROM v_inventory
WHERE variant_id = :'taladro' AND location_id IN (:'dep', :'cha') ORDER BY location;
SELECT fn_receive_transfer(:'tr') \g /dev/null
SELECT 'recibido, sin pagar' AS momento, status, hold_reason FROM fulfillment_orders WHERE order_id = :'o3';
INSERT INTO payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (:'ferre', :'o3', :'pm_bs', 'VES', round(90*:rate,2), 1, round(90*:rate,2), 90);
SELECT fn_refresh_order_payment(:'o3') \g /dev/null
SELECT 'pagado' AS momento, status, hold_reason FROM fulfillment_orders WHERE order_id = :'o3';
UPDATE fulfillment_orders SET status = 'ready_for_pickup', ready_at = now() WHERE order_id = :'o3';
SELECT fn_fulfill(id) FROM fulfillment_orders WHERE order_id = :'o3' \g /dev/null
SELECT number, status, fulfillment_status FROM orders WHERE id = :'o3';

\echo ''
\echo '== 4. Delivery local: solo Chacao hace delivery propio'
INSERT INTO orders (tenant_id, channel, currency, exchange_rate, total, total_ves, fulfillment_type, shipping_address)
VALUES (:'ferre', 'whatsapp', 'USD', :rate, 6, round(6*:rate,2), 'local_delivery', '{"latitude":10.49,"longitude":-66.85}')
RETURNING id AS o4 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (:'ferre', :'o4', :'torn', 'Tornillos', 2, 3, 6);
SELECT fn_route_order(:'o4') \g /dev/null
SELECT l.name AS sede, fo.delivery_method FROM fulfillment_orders fo JOIN locations l ON l.id = fo.assigned_location_id WHERE fo.order_id = :'o4';

\echo ''
\echo '== 5. Venta en el POS de Chacao: se despacha en el acto'
INSERT INTO orders (tenant_id, channel, location_id, currency, exchange_rate, total, total_ves, fulfillment_type)
VALUES (:'ferre', 'pos', :'cha', 'USD', :rate, 3, round(3*:rate,2), 'in_store') RETURNING id AS o5 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total)
VALUES (:'ferre', :'o5', :'torn', 'Tornillos', 1, 3, 3);
INSERT INTO payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency)
VALUES (:'ferre', :'o5', :'pm_bs', 'VES', round(3*:rate,2), 1, round(3*:rate,2), 3);
SELECT fn_route_order(:'o5') \g /dev/null
SELECT fn_refresh_order_payment(:'o5') \g /dev/null
SELECT fn_fulfill(id) FROM fulfillment_orders WHERE order_id = :'o5' \g /dev/null
SELECT status, fulfillment_status FROM orders WHERE id = :'o5';
SELECT product, on_hand, committed, available FROM v_inventory WHERE location_id = :'cha' AND variant_id = :'torn';

\echo ''
\echo '== 6. Devolución cruzada: el pedido 1 (enviado desde Valencia) se devuelve en Chacao'
SELECT id AS oi_tal FROM order_items WHERE order_id = :'o1' AND variant_id = :'taladro' \gset
INSERT INTO returns (tenant_id, order_id, number, channel, received_at_location_id, status, refund_method)
VALUES (:'ferre', :'o1', 'DEV-0001', 'pos', :'cha', 'open', 'original') RETURNING id AS r1 \gset
INSERT INTO return_lines (tenant_id, return_id, order_item_id, quantity, reason, condition) VALUES
  (:'ferre', :'r1', :'oi_tal', 1, 'changed_mind', 'resellable'),
  (:'ferre', :'r1', :'oi_tal', 1, 'defective', 'damaged');
SELECT fn_process_return(:'r1') AS reembolsado_usd;
SELECT payment_status FROM orders WHERE id = :'o1';
SELECT kind, currency, round(amount, 2) AS monto, amount_order_currency FROM payments WHERE order_id = :'o1' ORDER BY created_at;
SELECT on_hand, damaged, available FROM inventory_levels WHERE variant_id = :'taladro' AND location_id = :'cha';
INSERT INTO returns (tenant_id, order_id, number, channel, received_at_location_id, status, refund_method)
VALUES (:'ferre', :'o1', 'DEV-0002', 'pos', :'cha', 'open', 'original') RETURNING id AS r2 \gset
INSERT INTO return_lines (tenant_id, return_id, order_item_id, quantity) VALUES (:'ferre', :'r2', :'oi_tal', 1);
DO $$ BEGIN
  PERFORM fn_process_return((SELECT id FROM returns WHERE number = 'DEV-0002'));
  RAISE EXCEPTION 'FALLO: se devolvió más de lo vendido';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FALLO%' THEN RAISE; END IF;
  RAISE NOTICE 'OK: %', SQLERRM;
END $$;

\echo ''
\echo '== 7. Conteo en Chacao: faltó 1 caja de tornillos'
INSERT INTO inventory_counts (tenant_id, location_id, scope) VALUES (:'ferre', :'cha', 'Pasillo tornillería') RETURNING id AS cnt \gset
INSERT INTO inventory_count_lines (tenant_id, count_id, variant_id, expected, counted)
SELECT :'ferre', :'cnt', :'torn', on_hand, on_hand - 1 FROM inventory_levels WHERE variant_id = :'torn' AND location_id = :'cha';
SELECT fn_apply_inventory_count(:'cnt') AS ajustes;
SELECT on_hand, available FROM inventory_levels WHERE variant_id = :'torn' AND location_id = :'cha';

\echo ''
\echo '== 8. Orden de compra al proveedor -> aparece como incoming en el depósito'
INSERT INTO suppliers (tenant_id, name, rif) VALUES (:'ferre', 'Tornillería Nacional', 'J-30111222-3') RETURNING id AS sup \gset
INSERT INTO purchase_orders (tenant_id, number, supplier_id, destination_id, status, expected_at)
VALUES (:'ferre', 'OC-0001', :'sup', :'dep', 'ordered', current_date + 7) RETURNING id AS po \gset
INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, variant_id, quantity_ordered, unit_cost)
VALUES (:'ferre', :'po', :'torn', 100, 1.2);
SELECT location, product, on_hand, available, incoming FROM v_inventory WHERE variant_id = :'torn' AND location_id = :'dep';

\echo ''
\echo '== 9. Venta B2B a crédito: compromiso firme, sin espera de pago; cuenta por cobrar con retención'
INSERT INTO orders (tenant_id, channel, customer_id, currency, exchange_rate, total, total_ves, fulfillment_type,
                    payment_due_at, location_id)
VALUES (:'ferre', 'b2b', :'empresa', 'USD', :rate, 90, round(90*:rate,2), 'in_store', now() + interval '30 days', :'dep')
RETURNING id AS o9 \gset
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, quantity, unit_price, line_total, tax_rate, tax_amount)
VALUES (:'ferre', :'o9', :'torn', 'Tornillos', 30, 3, 90, 16, 12.41);
SELECT fn_route_order(:'o9') \g /dev/null
SELECT fo.status, c.expires_at IS NULL AS compromiso_firme FROM fulfillment_orders fo
JOIN inventory_commitments c ON c.order_id = fo.order_id WHERE fo.order_id = :'o9';
INSERT INTO fiscal_documents (tenant_id, order_id, document_type, issuing_mode, document_number, emitter_rif, emitter_name,
       customer_id, customer_name, exchange_rate, exchange_rate_date, tax_base_ves, iva_amount_ves, total_ves, status)
VALUES (:'ferre', :'o9', 'invoice', 'digital', '00000001', 'J-50000000-1', 'Ferretería El Tornillo', :'empresa',
        'Construcciones Ávila C.A.', :rate, current_date, round(77.59*:rate,2), round(12.41*:rate,2), round(90*:rate,2), 'issued')
RETURNING id AS fd9 \gset
INSERT INTO withholding_receipts (tenant_id, customer_id, fiscal_document_id, tax, receipt_number, receipt_date,
       fiscal_period, base_ves, rate, amount_ves)
VALUES (:'ferre', :'empresa', :'fd9', 'IVA', '20261000000123', current_date, '2026-10',
        round(12.41*:rate,2), 75, round(12.41*0.75*:rate,2));
SELECT customer, total, paid, round(withheld, 2) AS retenido_usd, round(balance, 2) AS saldo_usd, days_overdue
FROM v_receivables WHERE order_id = :'o9';

\echo ''
\echo '== 10. Tarjeta de regalo: se canjea en cualquier canal, no puede quedar negativa'
INSERT INTO gift_cards (tenant_id, code_hash, last_chars, initial_value, balance, customer_id)
VALUES (:'ferre', md5('GIFT-ABCD-1234'), '1234', 20, 20, :'maria') RETURNING id AS gc \gset
INSERT INTO gift_card_transactions (tenant_id, gift_card_id, amount, order_id) VALUES (:'ferre', :'gc', -5, :'o5');
SELECT last_chars, initial_value, balance FROM gift_cards WHERE id = :'gc';
DO $$ BEGIN
  INSERT INTO gift_card_transactions (tenant_id, gift_card_id, amount)
  SELECT tenant_id, id, -20 FROM gift_cards WHERE last_chars = '1234';
  RAISE EXCEPTION 'FALLO: saldo negativo';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK: canje mayor al saldo rechazado';
END $$;

\echo ''
\echo '== 11. Eventos emitidos para webhooks / ERP (outbox)'
SELECT topic, count(*) FROM event_outbox WHERE tenant_id = :'ferre' GROUP BY 1 ORDER BY 1;

\echo ''
\echo '== 12. Lo que ve cada canal'
SELECT channel, name, price, price_ves, available FROM v_channel_catalog ORDER BY name, channel;
COMMIT;

\echo '== RLS: la arepera no ve despachos, traslados ni retornos del otro comercio'
BEGIN;
SET LOCAL ROLE app_rw;
SELECT set_config('app.tenant_id', :'arepera', true) \g /dev/null
SELECT (SELECT count(*) FROM fulfillment_orders fo JOIN locations l ON l.id = fo.assigned_location_id
        WHERE l.name IN ('Depósito Valencia','Tienda Chacao')) AS despachos_ajenos,
       (SELECT count(*) FROM stock_transfers) AS traslados, (SELECT count(*) FROM returns) AS retornos,
       (SELECT count(*) FROM event_outbox WHERE tenant_id <> :'arepera') AS eventos_ajenos;
COMMIT;
