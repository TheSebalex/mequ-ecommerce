-- =====================================================================
--  IMPORTACIÓN DE COMERCIOS: sistema de catálogos (MSSQL)  ->  plataforma
--
--  La plataforma se despliega aparte del catálogo, que sigue operando para
--  negocios pequeños. Este script trae comercios del catálogo cuando suben
--  de nivel, de a uno o por lotes, sin tocar el catálogo.
--
--  Requisitos previos
--    1. 01_schema.sql y 02_seed.sql ya aplicados en la base de la plataforma.
--    2. Una copia de las tablas del catálogo en el schema "legacy" de esa base
--       (pgloader mssql://... o export CSV + COPY), mismos nombres de columna.
--    3. Ejecutar como dueño de las tablas (RLS no aplica al dueño).
--
--  Parámetros (antes de correrlo, en la misma sesión):
--    SET migration.legacy_user_ids = '12,57';   -- vacío = todos los pendientes
--    SET migration.platform_domain = 'tudominio.com';
--
--  Re-ejecutable: los comercios ya importados se saltan; datos globales
--  (planes, tasas, reportes) no se duplican. Una transacción por corrida.
-- =====================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE SCHEMA IF NOT EXISTS migr;

CREATE OR REPLACE FUNCTION migr.slugify(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(trim(both '-' FROM regexp_replace(lower(public.unaccent(coalesce(t,''))), '[^a-z0-9]+', '-', 'g')), ''), 'item')
$$;

CREATE OR REPLACE FUNCTION migr.to_num(t text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t ~ '^\s*-?[0-9]+([.,][0-9]+)?\s*$' THEN replace(trim(t), ',', '.')::numeric END
$$;

-- ---------------------------------------------------------------------
-- 0. Alcance de esta corrida: comercios pedidos y aún no importados.
--    Las vistas lg_* muestran solo sus filas; el resto del script lee de ellas.
-- ---------------------------------------------------------------------
DROP TABLE IF EXISTS tmp_scope CASCADE;
CREATE TEMP TABLE tmp_scope AS
SELECT u.id FROM legacy.users u
WHERE (nullif(current_setting('migration.legacy_user_ids', true), '') IS NULL
       OR u.id = ANY (string_to_array(current_setting('migration.legacy_user_ids', true), ',')::int[]))
  AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.legacy_user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM users x WHERE x.legacy_user_id = u.id)
  -- los admin de la plataforma solo entran en una corrida completa
  AND (NOT coalesce(u.admin, false) OR nullif(current_setting('migration.legacy_user_ids', true), '') IS NULL);

CREATE TEMP VIEW lg_users            AS SELECT * FROM legacy.users WHERE id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_sub_users        AS SELECT * FROM legacy.sub_users WHERE owner_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_images           AS SELECT * FROM legacy.images WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_branches         AS SELECT * FROM legacy.branches WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_categories       AS SELECT * FROM legacy.categories WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_menu_items       AS SELECT * FROM legacy.menu_items WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_menu_items_images AS SELECT * FROM legacy.menu_items_images WHERE menu_item_id IN (SELECT id FROM lg_menu_items);
CREATE TEMP VIEW lg_menu_items_categories AS SELECT * FROM legacy.menu_items_categories WHERE menu_item_id IN (SELECT id FROM lg_menu_items);
CREATE TEMP VIEW lg_extras           AS SELECT * FROM legacy.extras WHERE menu_item_id IN (SELECT id FROM lg_menu_items);
CREATE TEMP VIEW lg_options          AS SELECT * FROM legacy.options WHERE menu_item_id IN (SELECT id FROM lg_menu_items);
CREATE TEMP VIEW lg_option_values    AS SELECT * FROM legacy.option_values WHERE option_id IN (SELECT id FROM lg_options);
CREATE TEMP VIEW lg_promotions       AS SELECT * FROM legacy.promotions WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_orders           AS SELECT * FROM legacy.orders WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_payment_methods  AS SELECT * FROM legacy.payment_methods WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_deliveries       AS SELECT * FROM legacy.deliveries WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_restaurant_tables AS SELECT * FROM legacy.restaurant_tables WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_order_comment_presets AS SELECT * FROM legacy.order_comment_presets WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_inventory        AS SELECT * FROM legacy.inventory WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_inventory_entries AS SELECT * FROM legacy.inventory_entries WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_inventory_entries_line AS SELECT * FROM legacy.inventory_entries_line WHERE inventory_entry_id IN (SELECT id FROM lg_inventory_entries);
CREATE TEMP VIEW lg_inventory_adjustments AS SELECT * FROM legacy.inventory_adjustments WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_inventory_outputs AS SELECT * FROM legacy.inventory_outputs WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_billing          AS SELECT * FROM legacy.billing WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_billing_reminders AS SELECT * FROM legacy.billing_reminders WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_page_views       AS SELECT * FROM legacy.page_views WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_product_views    AS SELECT * FROM legacy.product_views WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_users_reports    AS SELECT * FROM legacy.users_reports WHERE user_id IN (SELECT id FROM tmp_scope);
CREATE TEMP VIEW lg_sub_users_reports AS SELECT * FROM legacy.sub_users_reports WHERE sub_user_id IN (SELECT id FROM lg_sub_users);
-- Globales: solo lo que falta
CREATE TEMP VIEW lg_billing_types    AS SELECT * FROM legacy.billing_types;
CREATE TEMP VIEW lg_currencies       AS SELECT * FROM legacy.currencies;
CREATE TEMP VIEW lg_rates            AS SELECT * FROM legacy.rates;
CREATE TEMP VIEW lg_reports          AS SELECT * FROM legacy.reports r
                                        WHERE NOT EXISTS (SELECT 1 FROM public.reports x WHERE x.legacy_id = r.id);
CREATE TEMP VIEW lg_reports_queries  AS SELECT * FROM legacy.reports_queries WHERE report_id IN (SELECT id FROM lg_reports);
CREATE TEMP VIEW lg_reports_variables AS SELECT * FROM legacy.reports_variables WHERE report_id IN (SELECT id FROM lg_reports);

-- ---------------------------------------------------------------------
-- 1. Monedas y tasas históricas (se asumen tasas BCV)
-- ---------------------------------------------------------------------
INSERT INTO currencies (code, name, symbol)
SELECT DISTINCT upper(trim(c.code)), coalesce(c.name, upper(trim(c.code))), upper(trim(c.code))
FROM lg_currencies c
WHERE upper(trim(c.code)) NOT IN (SELECT code FROM currencies)
  AND length(trim(c.code)) BETWEEN 3 AND 10;

INSERT INTO exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, published_at)
SELECT NULL, 'BCV', upper(trim(c.code)), 'VES', r.amount, r.datetime::date,
       r.datetime AT TIME ZONE 'America/Caracas', r.datetime AT TIME ZONE 'America/Caracas'
FROM lg_rates r
JOIN lg_currencies c ON c.id = r.currency_id
WHERE r.amount > 0 AND r.datetime IS NOT NULL AND upper(trim(c.code)) <> 'VES'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. Planes legacy, tenants, dominios, configuración
-- ---------------------------------------------------------------------
INSERT INTO plans (code, name, is_public, features)
SELECT 'legacy_' || migr.slugify(bt.billing_type_unique), 'Legacy - ' || coalesce(bt.name, bt.billing_type_unique),
       false, '{"ecommerce":false,"pos":false,"legacy":true}'
FROM lg_billing_types bt
ON CONFLICT (code) DO NOTHING;

INSERT INTO plan_prices (plan_id, legacy_code, interval_months, amount_per_month_usd)
SELECT p.id, bt.billing_type_unique, greatest(coalesce(bt.n_months,1),1), coalesce(bt.amount_per_month,0)
FROM lg_billing_types bt
JOIN plans p ON p.code = 'legacy_' || migr.slugify(bt.billing_type_unique)
ON CONFLICT DO NOTHING;

-- Los usuarios admin de la plataforma NO se convierten en comercio
WITH src AS (
  SELECT u.*, migr.slugify(coalesce(nullif(trim(u.company_slug),''), u.username, u.restaurant_name)) AS base_slug
  FROM lg_users u
  WHERE NOT coalesce(u.admin, false)
), ranked AS (
  SELECT s.*, row_number() OVER (PARTITION BY base_slug ORDER BY id) AS rn FROM src s
)
INSERT INTO tenants (legacy_user_id, slug, trade_name, business_type, fiscal_address, email,
                     status, is_demo, onboarding, admin_notes, created_at)
SELECT id,
       CASE WHEN rn = 1 AND NOT EXISTS (SELECT 1 FROM tenants x WHERE x.slug = base_slug)
            THEN base_slug ELSE base_slug || '-' || id END,
       restaurant_name, business_type, restaurant_address, nullif(trim(email),''),
       CASE WHEN NOT coalesce(active, true)          THEN 'suspended'
            WHEN coalesce(free_trial_active, false)  THEN 'trial'
            WHEN end_billing_date < now()            THEN 'past_due'
            ELSE 'active' END,
       coalesce(is_demo, false),
       jsonb_build_object('configured', coalesce(configured,false), 'tour_completed', coalesce(tour_completed,false)),
       admin_notes, coalesce(creation_date, now())
FROM ranked;

-- Comercios creados en ESTA corrida
DROP TABLE IF EXISTS tmp_batch;
CREATE TEMP TABLE tmp_batch AS
SELECT id FROM tenants WHERE legacy_user_id IN (SELECT id FROM tmp_scope);

INSERT INTO tenant_domains (tenant_id, hostname, kind, is_primary, verified_at, ssl_status)
SELECT t.id, t.slug || '.' || coalesce(nullif(current_setting('migration.platform_domain', true),''), 'tudominio.com'),
       'subdomain', true, now(), 'active'
FROM tenants t WHERE t.id IN (SELECT id FROM tmp_batch);

INSERT INTO tenant_settings (tenant_id, pricing_currency, rate_source, show_ves_prices,
                             allow_sales_without_stock, tables_enabled,
                             kitchen_print_only_in_progress, ticket_show_prices)
SELECT t.id,
       CASE
         WHEN upper(trim(u.currency)) IN (SELECT code FROM currencies) THEN upper(trim(u.currency))
         WHEN upper(trim(u.currency)) IN ('BS','BS.','BSS','BSD','VEF','BOLIVARES') THEN 'VES'
         WHEN upper(trim(u.currency)) IN ('€','EURO','EUROS') THEN 'EUR'
         ELSE 'USD' END,
       CASE WHEN u.custom_rate > 0 THEN 'custom' ELSE 'BCV' END,
       NOT coalesce(u.hide_bs_prices, false),
       coalesce(u.allow_sales_without_stock, false),
       coalesce(u.tables_enabled, false),
       coalesce(u.print_only_in_progress, true),
       coalesce(u.ticket_show_prices, true)
FROM tenants t JOIN lg_users u ON u.id = t.legacy_user_id;

-- Tasa personalizada vigente desde hoy (los pedidos históricos usan BCV)
INSERT INTO exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from)
SELECT t.id, 'custom', 'USD', 'VES', u.custom_rate, current_date, now()
FROM tenants t JOIN lg_users u ON u.id = t.legacy_user_id
WHERE u.custom_rate > 0;


-- ---------------------------------------------------------------------
-- 3. Usuarios, membresías y suscripciones
-- ---------------------------------------------------------------------
WITH src AS (
  SELECT u.*,
         row_number() OVER (PARTITION BY lower(trim(u.email))    ORDER BY u.id) AS rn_email,
         row_number() OVER (PARTITION BY lower(trim(u.username)) ORDER BY u.id) AS rn_user
  FROM lg_users u
)
INSERT INTO users (legacy_user_id, email, username, password_hash, full_name,
                   email_verified_at, is_platform_admin, is_active, created_at)
SELECT id,
       CASE WHEN rn_email = 1 AND NOT EXISTS (SELECT 1 FROM users x WHERE x.email = trim(src.email))
            THEN nullif(trim(email),'') END,
       CASE WHEN rn_user = 1 AND nullif(trim(username),'') IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM users x WHERE x.username = trim(src.username))
            THEN trim(username) ELSE 'user' || id END,
       password_hash, restaurant_name,
       CASE WHEN coalesce(email_verified,false) THEN coalesce(creation_date, now()) END,
       coalesce(admin, false), coalesce(active, true), coalesce(creation_date, now())
FROM src;

-- Subusuarios: si el username choca con uno existente se le agrega ".slug"
INSERT INTO users (legacy_sub_user_id, username, password_hash, full_name, is_active, created_at)
SELECT s.id,
       CASE WHEN EXISTS (SELECT 1 FROM users x WHERE x.username = s.username)
            THEN s.username || '.' || t.slug ELSE s.username END,
       s.password_hash, s.name, s.active, s.creation_date
FROM lg_sub_users s
JOIN tenants t ON t.legacy_user_id = s.owner_id;

INSERT INTO tenant_members (tenant_id, user_id, role_id, is_owner)
SELECT t.id, u.id, (SELECT id FROM roles WHERE tenant_id IS NULL AND code = 'owner'), true
FROM tenants t JOIN users u ON u.legacy_user_id = t.legacy_user_id
WHERE t.id IN (SELECT id FROM tmp_batch);

INSERT INTO tenant_members (tenant_id, user_id, role_id, extra_permissions, is_active)
SELECT t.id, u.id, (SELECT id FROM roles WHERE tenant_id IS NULL AND code = 'staff'),
       CASE WHEN s.permissions IS JSON ARRAY THEN s.permissions::jsonb ELSE '[]'::jsonb END,
       s.active
FROM lg_sub_users s
JOIN tenants t ON t.legacy_user_id = s.owner_id
JOIN users u   ON u.legacy_sub_user_id = s.id;

INSERT INTO subscriptions (tenant_id, plan_price_id, status, trial_ends_at,
                           current_period_start, current_period_end)
SELECT t.id, pp.id,
       CASE WHEN coalesce(u.free_trial_active,false) THEN 'trialing'
            WHEN u.end_billing_date < now()          THEN 'expired'
            ELSE 'active' END,
       CASE WHEN coalesce(u.free_trial_active,false) THEN u.end_billing_date END,
       u.start_billing_date, u.end_billing_date
FROM lg_users u
JOIN tenants t      ON t.legacy_user_id = u.id
JOIN plan_prices pp ON pp.legacy_code = u.billing_type_unique
WHERE u.start_billing_date IS NOT NULL AND u.end_billing_date IS NOT NULL;

-- billing.voucher (base64) NO se migra aquí: extraer a almacenamiento con un script
-- aparte y luego enlazar subscription_payments.proof_media_id.
INSERT INTO subscription_payments (tenant_id, plan_price_id, legacy_id, amount_usd, currency_paid,
                                   amount_paid, method, reference, status, paid_at)
SELECT t.id, pp.id, b.id, coalesce(b.amount,0), 'USD', coalesce(b.amount,0), 'legacy', b.reference,
       CASE WHEN lower(b.status) ~ 'aprob|approv|pagad|paid|confirm' THEN 'approved'
            WHEN lower(b.status) ~ 'rechaz|reject|anul'              THEN 'rejected'
            ELSE 'pending' END,
       coalesce(b.datetime AT TIME ZONE 'America/Caracas', now())
FROM lg_billing b
JOIN tenants t ON t.legacy_user_id = b.user_id
LEFT JOIN plan_prices pp ON pp.legacy_code = b.billing_type_unique;

INSERT INTO subscription_reminders (tenant_id, kind, end_date, sent_at)
SELECT t.id, r.kind, r.end_date, r.sent_at AT TIME ZONE 'America/Caracas'
FROM lg_billing_reminders r JOIN tenants t ON t.legacy_user_id = r.user_id;

-- ---------------------------------------------------------------------
-- 4. Medios, sedes, identidad visual
-- ---------------------------------------------------------------------
INSERT INTO media (tenant_id, legacy_id, kind, storage_key)
SELECT t.id, i.id,
       CASE WHEN i.kind IN ('image','video','file') THEN i.kind ELSE 'image' END,
       coalesce(nullif(i.handle,''), 'legacy/' || i.id)
FROM lg_images i JOIN tenants t ON t.legacy_user_id = i.user_id;

INSERT INTO locations (tenant_id, legacy_branch_id, code, name, phone, kind)
SELECT t.id, b.id, 'S' || row_number() OVER (PARTITION BY t.id ORDER BY b.id),
       coalesce(nullif(b.name,''), 'Sede ' || b.id), b.phone_number, 'store'
FROM lg_branches b JOIN tenants t ON t.legacy_user_id = b.user_id;

INSERT INTO locations (tenant_id, code, name, kind)
SELECT t.id, 'PRINCIPAL', 'Principal', 'store'
FROM tenants t
WHERE t.id IN (SELECT id FROM tmp_batch)
  AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.tenant_id = t.id);

UPDATE tenant_settings ts SET default_location_id = (
  SELECT l.id FROM locations l WHERE l.tenant_id = ts.tenant_id
  ORDER BY l.legacy_branch_id NULLS LAST, l.created_at LIMIT 1)
WHERE ts.tenant_id IN (SELECT id FROM tmp_batch);

INSERT INTO storefront_settings (tenant_id, mode, logo_media_id, banner_media_id,
       heading_background_media_id, heading_background_color, slogan, header_text, heading_content,
       logo_rounded, image_aspect_ratio, whatsapp_button, social_links)
SELECT t.id,
       CASE WHEN u.portfolio_mode THEN 'portfolio' ELSE 'catalog' END,
       ml.id, mb.id, mh.id, u.heading_background_color, u.restaurant_slogan, u.restaurant_header,
       u.restaurant_heading_content, coalesce(u.logo_rounded,false), u.image_aspect_ratio,
       coalesce(u.whatsapp_button, true),
       jsonb_strip_nulls(jsonb_build_object('facebook', nullif(u.facebook_url,''),
                                            'instagram', nullif(u.instagram_url,''),
                                            'tiktok', nullif(u.tiktok_url,'')))
FROM tenants t
JOIN lg_users u ON u.id = t.legacy_user_id
LEFT JOIN media ml ON ml.tenant_id = t.id AND ml.legacy_id = u.restaurant_logo_id
LEFT JOIN media mb ON mb.tenant_id = t.id AND mb.legacy_id = u.restaurant_banner_id
LEFT JOIN media mh ON mh.tenant_id = t.id AND mh.legacy_id = u.heading_background_id;

INSERT INTO themes (tenant_id, name, base_template, global_styles, is_active)
SELECT t.id, 'Migrado del catálogo', coalesce(nullif(u.layout_model,''), 'default'),
       jsonb_strip_nulls(jsonb_build_object('primary', nullif(u.theme_color,''),
                                            'background', nullif(u.background_color,''))),
       true
FROM tenants t JOIN lg_users u ON u.id = t.legacy_user_id;

-- Página de inicio publicada (el catálogo sigue viéndose igual tras migrar)
INSERT INTO pages (tenant_id, theme_id, page_type, title, route_path, status, draft_data)
SELECT t.id, th.id, 'home', t.trade_name, '/', 'published',
       '[{"type":"rate_badge"},{"type":"hero"},{"type":"category_list"},{"type":"product_grid","props":{"source":"all"}},{"type":"whatsapp_cta"}]'
FROM tenants t JOIN themes th ON th.tenant_id = t.id AND th.is_active
WHERE t.id IN (SELECT id FROM tmp_batch);

INSERT INTO page_versions (tenant_id, page_id, version, components_data)
SELECT tenant_id, id, 1, draft_data FROM pages WHERE page_type = 'home' AND published_version_id IS NULL;

UPDATE pages p SET published_version_id = v.id
FROM page_versions v WHERE v.page_id = p.id AND v.version = 1 AND p.published_version_id IS NULL;

-- Canales de venta, reglas de enrutamiento y configuración por defecto
SELECT fn_bootstrap_tenant(id) FROM tmp_batch;

-- ---------------------------------------------------------------------
-- 5. Catálogo
-- ---------------------------------------------------------------------
WITH src AS (
  SELECT c.*, t.id AS tid, migr.slugify(c.name) AS base_slug
  FROM lg_categories c JOIN tenants t ON t.legacy_user_id = c.user_id
), ranked AS (
  SELECT s.*, row_number() OVER (PARTITION BY tid, base_slug ORDER BY id) rn FROM src s
)
INSERT INTO categories (tenant_id, legacy_id, name, slug, icon, image_id, sort_order, is_featured, is_visible)
SELECT r.tid, r.id, r.name,
       CASE WHEN rn = 1 THEN base_slug ELSE base_slug || '-' || r.id END,
       r.icon::text, m.id, r.sort_order, r.is_featured, r.is_visible
FROM ranked r
LEFT JOIN media m ON m.tenant_id = r.tid AND m.legacy_id = r.image_id;

WITH src AS (
  SELECT mi.*, t.id AS tid, migr.slugify(mi.name) AS base_slug
  FROM lg_menu_items mi JOIN tenants t ON t.legacy_user_id = mi.user_id
), ranked AS (
  SELECT s.*, row_number() OVER (PARTITION BY tid, base_slug ORDER BY id) rn FROM src s
)
INSERT INTO products (tenant_id, legacy_id, kind, name, slug, description, primary_category_id,
                      track_inventory, status)
SELECT r.tid, r.id, 'simple', r.name,
       CASE WHEN rn = 1 THEN base_slug ELSE base_slug || '-' || r.id END,
       r.description, c.id, coalesce(r.inventariable,false),
       CASE WHEN coalesce(r.active,true) THEN 'active' ELSE 'archived' END
FROM ranked r
LEFT JOIN categories c ON c.tenant_id = r.tid AND c.legacy_id = r.category_id;

-- Publicación por canal: show_public -> tienda online y WhatsApp,
-- show_internal -> POS, show_private -> B2B (enlace privado)
INSERT INTO product_publications (tenant_id, product_id, channel_id)
SELECT p.tenant_id, p.id, sc.id
FROM lg_menu_items mi
JOIN tenants t  ON t.legacy_user_id = mi.user_id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = mi.id
JOIN sales_channels sc ON sc.tenant_id = t.id
 AND ((sc.code IN ('online_store','whatsapp') AND mi.show_public)
   OR (sc.code = 'pos' AND mi.show_internal)
   OR (sc.code = 'b2b' AND mi.show_private));

-- Variante por defecto. Códigos de barra duplicados: se conserva el primero.
WITH src AS (
  SELECT mi.*, p.id AS pid, p.tenant_id AS tid,
         row_number() OVER (PARTITION BY p.tenant_id, nullif(trim(mi.barcode),'') ORDER BY mi.id) AS rn_bar
  FROM lg_menu_items mi
  JOIN tenants t  ON t.legacy_user_id = mi.user_id
  JOIN products p ON p.tenant_id = t.id AND p.legacy_id = mi.id
)
INSERT INTO product_variants (tenant_id, product_id, sku, barcode, price, is_default)
SELECT tid, pid, 'LEG-' || id,
       CASE WHEN rn_bar = 1 THEN nullif(trim(barcode),'') END,
       greatest(coalesce(price,0),0), true
FROM src;

INSERT INTO product_categories (tenant_id, product_id, category_id, sort_index)
SELECT DISTINCT ON (p.id, c.id) p.tenant_id, p.id, c.id, x.sort_index
FROM (
  SELECT id AS item_id, category_id, user_id, 0 AS sort_index FROM lg_menu_items
  UNION ALL
  SELECT mic.menu_item_id, mic.category_id, mi.user_id, mic.sort_index
  FROM lg_menu_items_categories mic JOIN lg_menu_items mi ON mi.id = mic.menu_item_id
) x
JOIN tenants t    ON t.legacy_user_id = x.user_id
JOIN products p   ON p.tenant_id = t.id AND p.legacy_id = x.item_id
JOIN categories c ON c.tenant_id = t.id AND c.legacy_id = x.category_id
ORDER BY p.id, c.id, x.sort_index;

INSERT INTO product_media (tenant_id, product_id, media_id, sort_index)
SELECT DISTINCT ON (p.id, m.id) p.tenant_id, p.id, m.id, x.sort_index
FROM (
  SELECT id AS item_id, image_id, user_id, 0 AS sort_index FROM lg_menu_items WHERE image_id IS NOT NULL
  UNION ALL
  SELECT mii.menu_item_id, mii.image_id, mi.user_id, mii.sort_index + 1
  FROM lg_menu_items_images mii JOIN lg_menu_items mi ON mi.id = mii.menu_item_id
) x
JOIN tenants t  ON t.legacy_user_id = x.user_id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = x.item_id
JOIN media m    ON m.tenant_id = t.id AND m.legacy_id = x.image_id
ORDER BY p.id, m.id, x.sort_index;

-- Modificadores: options -> modifier_groups
INSERT INTO modifier_groups (tenant_id, legacy_id, name, selection, max_select, price_mode)
SELECT p.tenant_id, o.id, coalesce(nullif(o.name,''), 'Opciones'),
       CASE WHEN coalesce(o.multiple,false) THEN 'multiple' ELSE 'single' END,
       o.max_selectable,
       CASE WHEN o.price_mode IN ('none','add','replace') THEN o.price_mode ELSE 'none' END
FROM lg_options o
JOIN lg_menu_items mi ON mi.id = o.menu_item_id
JOIN tenants t  ON t.legacy_user_id = mi.user_id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = mi.id;

INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort_index)
SELECT g.tenant_id, p.id, g.id, 0
FROM lg_options o
JOIN modifier_groups g ON g.legacy_id = o.id
JOIN lg_menu_items mi ON mi.id = o.menu_item_id
JOIN products p ON p.tenant_id = g.tenant_id AND p.legacy_id = mi.id;

-- option_values (tabla normalizada)
INSERT INTO modifier_options (tenant_id, group_id, legacy_id, legacy_source, name, price_delta, sort_index)
SELECT g.tenant_id, g.id, ov.id, 'option_values', ov.name, coalesce(ov.price,0), ov.sort_index
FROM lg_option_values ov JOIN modifier_groups g ON g.legacy_id = ov.option_id;

-- options.options (JSON antiguo) solo si el grupo no tiene option_values
INSERT INTO modifier_options (tenant_id, group_id, legacy_source, name, price_delta, sort_index)
SELECT g.tenant_id, g.id, 'options_json',
       CASE jsonb_typeof(e.val) WHEN 'string' THEN e.val #>> '{}'
            ELSE coalesce(e.val->>'name', e.val->>'nombre', e.val->>'label', 'Opción ' || e.ord) END,
       coalesce(migr.to_num(coalesce(e.val->>'price', e.val->>'precio')), 0),
       e.ord - 1
FROM lg_options o
JOIN modifier_groups g ON g.legacy_id = o.id
CROSS JOIN LATERAL jsonb_array_elements(o.options::jsonb) WITH ORDINALITY AS e(val, ord)
WHERE o.options IS JSON ARRAY
  AND NOT EXISTS (SELECT 1 FROM lg_option_values ov WHERE ov.option_id = o.id);

-- extras -> un grupo "Extras" (múltiple, suma precio) por producto
CREATE TEMP TABLE tmp_extras_group ON COMMIT DROP AS
SELECT x.*, gen_random_uuid() AS group_id
FROM (
  SELECT DISTINCT p.tenant_id, p.id AS product_id, e.menu_item_id
  FROM lg_extras e
  JOIN lg_menu_items mi ON mi.id = e.menu_item_id
  JOIN tenants t  ON t.legacy_user_id = mi.user_id
  JOIN products p ON p.tenant_id = t.id AND p.legacy_id = mi.id
) x;

INSERT INTO modifier_groups (id, tenant_id, name, selection, min_select, price_mode)
SELECT group_id, tenant_id, 'Extras', 'multiple', 0, 'add' FROM tmp_extras_group;

INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort_index)
SELECT tenant_id, product_id, group_id, 99 FROM tmp_extras_group;

INSERT INTO modifier_options (tenant_id, group_id, legacy_id, legacy_source, name, price_delta, sort_index)
SELECT x.tenant_id, x.group_id, e.id, 'extras', e.name, coalesce(e.price,0),
       row_number() OVER (PARTITION BY e.menu_item_id ORDER BY e.id) - 1
FROM lg_extras e JOIN tmp_extras_group x ON x.menu_item_id = e.menu_item_id;

-- Promociones (menu_items = lista de ids en texto)
INSERT INTO promotions (tenant_id, legacy_id, name, discount_type, value, applies_to, starts_at, ends_at)
SELECT t.id, pr.id, 'Promoción ' || pr.id,
       CASE WHEN pr.discount_type = 'percent' THEN 'percent' ELSE 'amount' END,
       coalesce(CASE WHEN pr.discount_type = 'percent' THEN pr.percent ELSE pr.amount END, 0),
       CASE WHEN nullif(trim(pr.menu_items),'') IS NULL THEN 'all' ELSE 'items' END,
       pr.start_date AT TIME ZONE 'America/Caracas', pr.end_date AT TIME ZONE 'America/Caracas'
FROM lg_promotions pr JOIN tenants t ON t.legacy_user_id = pr.user_id;

INSERT INTO promotion_targets (tenant_id, promotion_id, product_id)
SELECT DISTINCT pm.tenant_id, pm.id, p.id
FROM lg_promotions pr
JOIN promotions pm ON pm.legacy_id = pr.id
CROSS JOIN LATERAL regexp_split_to_table(coalesce(pr.menu_items,''), '[^0-9]+') AS s(item_id)
JOIN products p ON p.tenant_id = pm.tenant_id AND p.legacy_id = nullif(s.item_id,'')::int;

-- ---------------------------------------------------------------------
-- 6. Operación: métodos de pago, delivery, mesas, notas
-- ---------------------------------------------------------------------
WITH src AS (
  SELECT pm.*, t.id AS tid, lower(public.unaccent(pm.name)) AS n
  FROM lg_payment_methods pm JOIN tenants t ON t.legacy_user_id = pm.user_id
), typed AS (
  SELECT s.*,
    CASE
      WHEN n ~ 'pago ?movil|pagomovil'                      THEN 'pago_movil'
      WHEN n ~ 'c2p'                                         THEN 'c2p'
      WHEN n ~ 'zelle'                                       THEN 'zelle'
      WHEN n ~ 'binance|usdt|cripto|crypto|bitcoin'          THEN 'crypto'
      WHEN n ~ 'efectivo|cash|contado'                       THEN 'cash'
      WHEN n ~ 'punto|debito|tarjeta|\mpos\M'                THEN 'debit_card'
      WHEN n ~ 'transfer'                                    THEN 'bank_transfer'
      ELSE 'other' END AS mtype,
    CASE
      WHEN n ~ 'binance|usdt'                                THEN 'USDT'
      WHEN n ~ 'zelle|\$|usd|dolar|divisa'                   THEN 'USD'
      WHEN n ~ '€|eur'                                       THEN 'EUR'
      ELSE 'VES' END AS cur
  FROM src s
)
-- verification_mode: efectivo y terminal físico no se verifican; el resto queda
-- 'manual' (contingencia) hasta que el comercio conecte la API de su banco.
INSERT INTO payment_methods (tenant_id, legacy_id, name, method_type, currency, igtf_applies,
                             requires_reference, requires_proof, verification_mode, sort_index)
SELECT tid, id, name, mtype, cur, cur <> 'VES',
       mtype IN ('pago_movil','c2p','bank_transfer','zelle','crypto'),
       false,   -- con API bancaria ya no se pide capture del pago
       CASE WHEN mtype IN ('cash','debit_card','credit_card') THEN 'none' ELSE 'manual' END,
       row_number() OVER (PARTITION BY tid ORDER BY id)
FROM typed;

INSERT INTO delivery_zones (tenant_id, legacy_id, location_id, name, fee)
SELECT t.id, d.id, l.id, coalesce(d.name, 'Zona ' || d.id), coalesce(d.rate, 0)
FROM lg_deliveries d
JOIN tenants t ON t.legacy_user_id = d.user_id
LEFT JOIN locations l ON l.tenant_id = t.id AND l.legacy_branch_id = d.branch_id;

INSERT INTO dining_tables (tenant_id, location_id, name, qr_token)
SELECT t.id, ts.default_location_id, rt.name, replace(gen_random_uuid()::text, '-', '')
FROM lg_restaurant_tables rt
JOIN tenants t ON t.legacy_user_id = rt.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id;

INSERT INTO order_note_presets (tenant_id, text)
SELECT t.id, p.text FROM lg_order_comment_presets p JOIN tenants t ON t.legacy_user_id = p.user_id;

-- ---------------------------------------------------------------------
-- 7. Clientes, vendedores y pedidos históricos
-- ---------------------------------------------------------------------
WITH docs AS (
  SELECT t.id AS tid, o.client_name, o.datetime,
         upper(substring(trim(o.client_document) FROM '^\s*([VEJGPCvejgpc])')) AS dtype,
         regexp_replace(o.client_document, '[^0-9]', '', 'g') AS dnum
  FROM lg_orders o JOIN tenants t ON t.legacy_user_id = o.user_id
  WHERE regexp_replace(coalesce(o.client_document,''), '[^0-9]', '', 'g') ~ '^[0-9]{5,10}$'
)
INSERT INTO customers (tenant_id, document_type, document_number, name)
SELECT DISTINCT ON (tid, coalesce(dtype,'V'), dnum)
       tid, coalesce(dtype,'V'), dnum, coalesce(nullif(trim(client_name),''), 'Cliente ' || dnum)
FROM docs
ORDER BY tid, coalesce(dtype,'V'), dnum, datetime DESC;

INSERT INTO sales_agents (tenant_id, member_id)
SELECT DISTINCT tm.tenant_id, tm.id
FROM lg_orders o
JOIN users u          ON u.legacy_sub_user_id = o.seller_id
JOIN tenant_members tm ON tm.user_id = u.id;

INSERT INTO orders (tenant_id, legacy_identifier, number, channel, location_id, customer_id,
                    customer_name, customer_document, sales_agent_id, status, payment_status,
                    fulfillment_type, fulfillment_status, currency, exchange_rate, legacy_data, placed_at, created_at,
                    completed_at, cancelled_at)
SELECT t.id, o.identifier,
       row_number() OVER (PARTITION BY t.id ORDER BY o.datetime NULLS FIRST, o.identifier),
       'online_store', ts.default_location_id, c.id,
       o.client_name, o.client_document, sa.id,
       st.status,
       CASE WHEN st.status = 'completed' THEN 'paid' ELSE 'unpaid' END,
       'pickup', CASE WHEN st.status = 'completed' THEN 'fulfilled' ELSE 'unfulfilled' END, ts.pricing_currency,
       CASE WHEN ts.pricing_currency = 'VES' THEN 1 ELSE coalesce(r.rate, 0) END,  -- 0 = tasa desconocida
       jsonb_build_object('items_raw', o.items, 'status_raw', o.status),
       coalesce(o.datetime AT TIME ZONE 'America/Caracas', now()),
       coalesce(o.datetime AT TIME ZONE 'America/Caracas', now()),
       CASE WHEN st.status = 'completed' THEN o.datetime AT TIME ZONE 'America/Caracas' END,
       CASE WHEN st.status = 'cancelled' THEN o.datetime AT TIME ZONE 'America/Caracas' END
FROM lg_orders o
JOIN tenants t ON t.legacy_user_id = o.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id
CROSS JOIN LATERAL (SELECT CASE
     WHEN lower(public.unaccent(coalesce(o.status,''))) ~ 'complet|entreg|finaliz|pagad|cerrad|done|deliver' THEN 'completed'
     WHEN lower(public.unaccent(coalesce(o.status,''))) ~ 'cancel|anul|rechaz'                            THEN 'cancelled'
     WHEN lower(public.unaccent(coalesce(o.status,''))) ~ 'prepar|proceso|progress|cocina'                THEN 'preparing'
     WHEN lower(public.unaccent(coalesce(o.status,''))) ~ 'listo|ready'                                   THEN 'ready'
     ELSE 'pending' END AS status) st
LEFT JOIN LATERAL (
  SELECT er.rate FROM exchange_rates er
  WHERE er.tenant_id IS NULL AND er.source = 'BCV' AND er.base_currency = ts.pricing_currency
    AND er.effective_from <= coalesce(o.datetime AT TIME ZONE 'America/Caracas', now())
  ORDER BY er.effective_from DESC LIMIT 1) r ON true
LEFT JOIN customers c ON c.tenant_id = t.id
     AND c.document_number = regexp_replace(o.client_document, '[^0-9]', '', 'g')
     AND c.document_type = coalesce(upper(substring(trim(o.client_document) FROM '^\s*([VEJGPCvejgpc])')),'V')
LEFT JOIN users su ON su.legacy_sub_user_id = o.seller_id
LEFT JOIN tenant_members tm ON tm.user_id = su.id AND tm.tenant_id = t.id
LEFT JOIN sales_agents sa ON sa.member_id = tm.id;

-- Ítems: solo si orders.items es un arreglo JSON reconocible (si no, queda en legacy_data)
INSERT INTO order_items (tenant_id, order_id, variant_id, product_name, sku, quantity,
                         unit_price, tax_rate, tax_amount, line_total, prep_status)
SELECT o.tenant_id, o.id, v.id,
       coalesce(e.val->>'name', e.val->>'nombre', e.val->>'title', p.name, 'Producto'),
       v.sku, q.qty, coalesce(q.price, v.price, 0), 0, 0,
       round(q.qty * coalesce(q.price, v.price, 0), 4),
       CASE WHEN o.status IN ('completed','cancelled') THEN 'done' ELSE 'pending' END
FROM orders o
JOIN lg_orders lo ON lo.identifier = o.legacy_identifier
CROSS JOIN LATERAL jsonb_array_elements(lo.items::jsonb) AS e(val)
CROSS JOIN LATERAL (SELECT
    coalesce(migr.to_num(coalesce(e.val->>'qty', e.val->>'quantity', e.val->>'cantidad')), 1) AS qty,
    migr.to_num(coalesce(e.val->>'price', e.val->>'precio', e.val->>'unit_price')) AS price,
    migr.to_num(coalesce(e.val->>'menu_item_id', e.val->>'id', e.val->>'item_id'))::int AS item_id) q
LEFT JOIN products p ON p.tenant_id = o.tenant_id AND p.legacy_id = q.item_id
LEFT JOIN product_variants v ON v.product_id = p.id AND v.is_default
WHERE lo.items IS JSON ARRAY AND jsonb_typeof(e.val) = 'object' AND q.qty > 0;

UPDATE orders o SET subtotal = s.sub, total = s.sub, total_ves = round(s.sub * o.exchange_rate, 2)
FROM (SELECT order_id, sum(line_total) sub FROM order_items GROUP BY order_id) s
WHERE s.order_id = o.id AND o.legacy_identifier IS NOT NULL AND o.tenant_id IN (SELECT id FROM tmp_batch);

INSERT INTO order_status_history (tenant_id, order_id, to_status, note, created_at)
SELECT tenant_id, id, status, 'Migrado del catálogo', placed_at FROM orders
WHERE legacy_identifier IS NOT NULL AND tenant_id IN (SELECT id FROM tmp_batch);

-- El correlativo de pedidos continúa después del último migrado
INSERT INTO document_sequences (tenant_id, document_type, series, next_number)
SELECT tenant_id, 'order', 'A', max(number) + 1 FROM orders
WHERE tenant_id IN (SELECT id FROM tmp_batch) GROUP BY tenant_id
ON CONFLICT (tenant_id, document_type, series) DO UPDATE SET next_number = EXCLUDED.next_number;

-- ---------------------------------------------------------------------
-- 8. Inventario: compras, kardex histórico y saldo de apertura
-- ---------------------------------------------------------------------
INSERT INTO suppliers (tenant_id, name)
SELECT DISTINCT t.id, trim(e.supplier)
FROM lg_inventory_entries e JOIN tenants t ON t.legacy_user_id = e.user_id
WHERE nullif(trim(e.supplier),'') IS NOT NULL;

INSERT INTO purchase_receipts (tenant_id, legacy_id, supplier_id, location_id, supplier_invoice_number,
                               description, currency, total, received_at)
SELECT t.id, e.id, s.id, ts.default_location_id, e.invoice_reference, e.description,
       ts.pricing_currency, e.total_cost, e.datetime AT TIME ZONE 'America/Caracas'
FROM lg_inventory_entries e
JOIN tenants t ON t.legacy_user_id = e.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id
LEFT JOIN suppliers s ON s.tenant_id = t.id AND s.name = trim(e.supplier);

INSERT INTO purchase_receipt_lines (tenant_id, receipt_id, variant_id, quantity, unit_cost)
SELECT pr.tenant_id, pr.id, v.id, l.qty, l.unit_cost
FROM lg_inventory_entries_line l
JOIN purchase_receipts pr ON pr.legacy_id = l.inventory_entry_id
JOIN products p ON p.tenant_id = pr.tenant_id AND p.legacy_id = l.menu_item_id
JOIN product_variants v ON v.product_id = p.id AND v.is_default
WHERE l.qty > 0;

CREATE TEMP TABLE tmp_hist ON COMMIT DROP AS
SELECT pr.tenant_id, prl.variant_id, pr.location_id, 'purchase'::varchar AS mtype,
       prl.quantity AS qty, prl.unit_cost, 'purchase_receipt'::varchar AS ref_type, pr.id AS ref_id,
       NULL::varchar AS reason, pr.received_at AS at
FROM purchase_receipt_lines prl JOIN purchase_receipts pr ON pr.id = prl.receipt_id
WHERE pr.tenant_id IN (SELECT id FROM tmp_batch)
UNION ALL
SELECT p.tenant_id, v.id, ts.default_location_id,
       CASE WHEN lower(coalesce(a.reason,'')) ~ 'merma|vencid|dañ|perd' THEN 'waste' ELSE 'adjustment' END,
       a.qty_change, NULL, NULL, NULL, a.reason, a.datetime AT TIME ZONE 'America/Caracas'
FROM lg_inventory_adjustments a
JOIN tenants t ON t.legacy_user_id = a.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = a.menu_item_id
JOIN product_variants v ON v.product_id = p.id AND v.is_default
WHERE a.qty_change <> 0
UNION ALL
SELECT p.tenant_id, v.id, ts.default_location_id, 'sale', -abs(op.qty), NULL,
       CASE WHEN o.id IS NOT NULL THEN 'order' END, o.id, op.reason,
       op.datetime AT TIME ZONE 'America/Caracas'
FROM lg_inventory_outputs op
JOIN tenants t ON t.legacy_user_id = op.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = op.menu_item_id
JOIN product_variants v ON v.product_id = p.id AND v.is_default
LEFT JOIN orders o ON o.tenant_id = t.id AND o.legacy_identifier = op.order_identifier
WHERE op.qty <> 0;

-- Apertura = saldo actual - suma del historial (cuadra el kardex con lg_inventory.qty)
INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity, reason, created_at)
SELECT p.tenant_id, v.id, ts.default_location_id, 'initial',
       i.qty - coalesce(h.sum_qty, 0), 'Saldo de apertura (migración)',
       coalesce(h.first_at, i.updated_at AT TIME ZONE 'America/Caracas', now()) - interval '1 second'
FROM lg_inventory i
JOIN tenants t ON t.legacy_user_id = i.user_id
JOIN tenant_settings ts ON ts.tenant_id = t.id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = i.menu_item_id
JOIN product_variants v ON v.product_id = p.id AND v.is_default
LEFT JOIN (SELECT variant_id, sum(qty) sum_qty, min(at) first_at FROM tmp_hist GROUP BY variant_id) h
       ON h.variant_id = v.id
WHERE i.qty - coalesce(h.sum_qty, 0) <> 0;

INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                 unit_cost, reference_type, reference_id, reason, created_at)
SELECT tenant_id, variant_id, location_id, mtype, qty, unit_cost, ref_type, ref_id, reason, at
FROM tmp_hist ORDER BY at;

UPDATE inventory_levels il SET min_qty = i.min_qty
FROM lg_inventory i
JOIN tenants t ON t.legacy_user_id = i.user_id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = i.menu_item_id
JOIN product_variants v ON v.product_id = p.id AND v.is_default
WHERE il.variant_id = v.id AND i.min_qty IS NOT NULL;

-- ---------------------------------------------------------------------
-- 9. Analítica y reportes
-- ---------------------------------------------------------------------
INSERT INTO page_views (tenant_id, app, path, referrer, referrer_host, utm_source, utm_medium,
                        utm_campaign, utm_term, utm_content, created_at)
SELECT t.id, pv.app, pv.path, pv.referrer, pv.referrer_host, pv.utm_source, pv.utm_medium,
       pv.utm_campaign, pv.utm_term, pv.utm_content, pv.created_at AT TIME ZONE 'America/Caracas'
FROM lg_page_views pv JOIN tenants t ON t.legacy_user_id = pv.user_id;

INSERT INTO product_views (tenant_id, product_id, created_at)
SELECT p.tenant_id, p.id, v.created_at AT TIME ZONE 'America/Caracas'
FROM lg_product_views v
JOIN tenants t ON t.legacy_user_id = v.user_id
JOIN products p ON p.tenant_id = t.id AND p.legacy_id = v.menu_item_id;

INSERT INTO reports (tenant_id, legacy_id, title, description, content, configuration,
                     visible_to_tenants, created_by, last_executed_at, last_executed_by)
SELECT NULL, r.id, r.title, r.description, r.content,
       CASE WHEN r.configuration IS JSON THEN r.configuration::jsonb
            WHEN r.configuration IS NOT NULL THEN to_jsonb(r.configuration) END,
       r.visible_to_tenants, uc.id, r.last_exec AT TIME ZONE 'America/Caracas', ue.id
FROM lg_reports r
LEFT JOIN users uc ON uc.legacy_user_id = r.created_user
LEFT JOIN users ue ON ue.legacy_user_id = r.last_exec_user_id;

INSERT INTO report_queries (report_id, identifier, name, content, sort_index)
SELECT rp.id, q.identifier, q.name, q.content, q.sort_index
FROM lg_reports_queries q JOIN reports rp ON rp.legacy_id = q.report_id;

INSERT INTO report_variables (report_id, identifier, name, var_type, query, multiple,
                              return_field, show_field, depends_on)
SELECT rp.id, v.identifier, v.name, v.type, v.query, coalesce(v.multiple,false),
       v.return_field, v.show_field, v.depends_on
FROM lg_reports_variables v JOIN reports rp ON rp.legacy_id = v.report_id;

INSERT INTO report_access (report_id, tenant_id, user_id)
SELECT rp.id, t.id, u.id
FROM lg_users_reports ur
JOIN reports rp ON rp.legacy_id = ur.report_id
JOIN users u ON u.legacy_user_id = ur.user_id
LEFT JOIN tenants t ON t.legacy_user_id = ur.user_id
UNION
SELECT rp.id, tm.tenant_id, u.id
FROM lg_sub_users_reports sr
JOIN reports rp ON rp.legacy_id = sr.report_id
JOIN users u ON u.legacy_sub_user_id = sr.sub_user_id
JOIN tenant_members tm ON tm.user_id = u.id;

DROP TABLE tmp_scope CASCADE;
DROP TABLE tmp_batch;
COMMIT;
