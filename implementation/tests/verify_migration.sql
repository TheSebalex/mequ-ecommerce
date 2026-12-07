\pset footer off
\echo '--- tenants'
SELECT legacy_user_id, slug, trade_name, status FROM tenants ORDER BY legacy_user_id;
\echo '--- usuarios (colisión de username)'
SELECT coalesce(legacy_user_id::text,'sub '||legacy_sub_user_id) src, email, username, is_platform_admin FROM users ORDER BY 1;
\echo '--- settings'
SELECT t.slug, s.pricing_currency, s.rate_source, s.show_ves_prices, l.name default_loc FROM tenant_settings s JOIN tenants t ON t.id=s.tenant_id JOIN locations l ON l.id=s.default_location_id;
\echo '--- categorías (slug duplicado)'
SELECT c.legacy_id, c.name, c.slug FROM categories c ORDER BY legacy_id;
\echo '--- productos + variante (barcode duplicado)'
SELECT p.legacy_id, p.slug, v.sku, v.barcode, v.price, p.status,
       (SELECT string_agg(sc.code, ',' ORDER BY sc.code) FROM product_publications pp JOIN sales_channels sc ON sc.id=pp.channel_id WHERE pp.product_id=p.id) AS canales
FROM products p JOIN product_variants v ON v.product_id=p.id ORDER BY 1;
\echo '--- modificadores'
SELECT p.name prod, g.name grupo, g.selection, g.price_mode, o.name opcion, o.price_delta, o.legacy_source
FROM product_modifier_groups pmg JOIN products p ON p.id=pmg.product_id JOIN modifier_groups g ON g.id=pmg.group_id
JOIN modifier_options o ON o.group_id=g.id ORDER BY p.legacy_id, g.name, o.sort_index;
\echo '--- inventario: saldo debe = legacy.inventory.qty'
SELECT p.legacy_id, il.on_hand, il.min_qty, li.qty AS legacy_qty, il.on_hand = li.qty AS ok
FROM inventory_levels il JOIN product_variants v ON v.id=il.variant_id JOIN products p ON p.id=v.product_id
JOIN legacy.inventory li ON li.menu_item_id=p.legacy_id ORDER BY 1;
\echo '--- kardex producto 1'
SELECT m.movement_type, m.quantity, m.reference_type, m.created_at FROM inventory_movements m
JOIN product_variants v ON v.id=m.variant_id JOIN products p ON p.id=v.product_id WHERE p.legacy_id=1 ORDER BY created_at;
\echo '--- métodos de pago'
SELECT name, method_type, currency, igtf_applies, requires_reference FROM payment_methods ORDER BY legacy_id;
\echo '--- pedidos'
SELECT legacy_identifier, number, status, payment_status, exchange_rate, total, total_ves, customer_id IS NOT NULL has_cust, sales_agent_id IS NOT NULL has_agent FROM orders ORDER BY placed_at;
SELECT o.legacy_identifier, oi.product_name, oi.quantity, oi.unit_price, oi.line_total, oi.variant_id IS NOT NULL linked FROM order_items oi JOIN orders o ON o.id=oi.order_id;
\echo '--- clientes'
SELECT document_type, document_number, name FROM customers;
\echo '--- promos / suscripciones / reportes / páginas'
SELECT pm.name, pm.value, count(pt.*) targets FROM promotions pm LEFT JOIN promotion_targets pt ON pt.promotion_id=pm.id GROUP BY 1,2;
SELECT t.slug, s.status, s.current_period_end FROM subscriptions s JOIN tenants t ON t.id=s.tenant_id;
SELECT r.title, count(ra.*) accesos FROM reports r LEFT JOIN report_access ra ON ra.report_id=r.id GROUP BY 1;
SELECT t.slug, p.route_path, p.status, p.published_version_id IS NOT NULL pub FROM pages p JOIN tenants t ON t.id=p.tenant_id;
SELECT t.slug, d.next_number FROM document_sequences d JOIN tenants t ON t.id=d.tenant_id;
