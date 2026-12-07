-- =====================================================================
--  DATOS SEMILLA DE PLATAFORMA (globales, sin tenant)
--  Ejecutar como dueño del esquema (no como rol de la app).
-- =====================================================================

INSERT INTO currencies (code, name, symbol, decimals, is_fiat) VALUES
  ('VES',  'Bolívar',          'Bs.', 2, true),
  ('USD',  'Dólar estadounidense', '$', 2, true),
  ('EUR',  'Euro',             '€',   2, true),
  ('COP',  'Peso colombiano',  'COL$',0, true),
  ('USDT', 'Tether (USDT)',    'USDT',2, false)
ON CONFLICT (code) DO NOTHING;

-- Bancos (códigos de 4 dígitos usados en Pago Móvil y transferencias)
INSERT INTO banks (code, name, short_name, is_active) VALUES
  ('0102','Banco de Venezuela','BDV',true), ('0104','Banco Venezolano de Crédito','BVC',true),
  ('0105','Banco Mercantil','Mercantil',true), ('0108','BBVA Provincial','Provincial',true),
  ('0114','Bancaribe','Bancaribe',true), ('0115','Banco Exterior','Exterior',true),
  ('0116','Banco Occidental de Descuento (fusionado con BNC)','BOD',false),
  ('0128','Banco Caroní','Caroní',true), ('0134','Banesco','Banesco',true),
  ('0137','Banco Sofitasa','Sofitasa',true), ('0138','Banco Plaza','Plaza',true),
  ('0146','Bangente','Bangente',true), ('0151','BFC Banco Fondo Común','BFC',true),
  ('0156','100% Banco','100% Banco',true), ('0157','DelSur','DelSur',true),
  ('0163','Banco del Tesoro','Tesoro',true), ('0166','Banco Agrícola de Venezuela','Agrícola',true),
  ('0168','Bancrecer','Bancrecer',true), ('0169','R4 Banco Microfinanciero (Mi Banco)','R4',true),
  ('0171','Banco Activo','Activo',true), ('0172','Bancamiga','Bancamiga',true),
  ('0173','Banco Internacional de Desarrollo','BID',true), ('0174','Banplus','Banplus',true),
  ('0175','Banco Bicentenario','Bicentenario',true), ('0177','BANFANB','BANFANB',true),
  ('0191','Banco Nacional de Crédito','BNC',true)
ON CONFLICT (code) DO NOTHING;

-- Adaptadores de integración. Las capacidades son las publicitadas a oct-2026:
-- CONFIRMARLAS con cada banco al firmar el convenio antes de activar el adaptador.
INSERT INTO payment_providers (code, name, kind, bank_code, capabilities, is_active) VALUES
  ('mock',          'Simulador (desarrollo y pruebas)', 'bank',       NULL,
   '{p2c_lookup,c2p,transfer_lookup,statement,webhook,refund}', true),
  ('bdv_api',       'Banco de Venezuela — conciliación Pago Móvil', 'bank', '0102', '{p2c_lookup}', false),
  ('mercantil_api', 'Mercantil — API de pagos',          'bank',       '0105', '{c2p,card}', false),
  ('bvc_api',       'Venezolano de Crédito — API',       'bank',       '0104', '{c2p,card}', false),
  ('bnc_api',       'BNC — API',                         'bank',       '0191', '{c2p,card}', false),
  ('tesoro_api',    'Banco del Tesoro — BT Pagos',       'bank',       '0163', '{c2p,p2c_lookup}', false),
  ('r4_api',        'R4 — C2P y validador',              'bank',       '0169', '{c2p,p2c_lookup}', false),
  ('megasoft',      'Mega Soft — validación multibanco', 'aggregator', NULL,   '{p2c_lookup}', false),
  ('binance_pay',   'Binance Pay',                       'crypto',     NULL,   '{webhook}', false)
ON CONFLICT (code) DO NOTHING;

-- Alícuotas de IVA (verificar vigencia con el contador antes de producción)
INSERT INTO tax_rates (tenant_id, code, name, rate, is_exempt) VALUES
  (NULL, 'G', 'IVA alícuota general',                 16.000, false),
  (NULL, 'R', 'IVA alícuota reducida',                 8.000, false),
  (NULL, 'A', 'IVA general + adicional (suntuarios)', 31.000, false),
  (NULL, 'E', 'Exento / exonerado',                    0.000, true)
ON CONFLICT DO NOTHING;

-- Roles plantilla (tenant_id NULL). Cada comercio puede crear los suyos.
INSERT INTO roles (tenant_id, code, name, permissions) VALUES
  (NULL, 'owner',     'Dueño',         '["*"]'),
  (NULL, 'admin',     'Administrador', '["catalog.*","inventory.*","orders.*","pos.*","reports.*","storefront.*","settings.read"]'),
  (NULL, 'cashier',   'Cajero',        '["pos.sell","pos.open_close","orders.read","customers.write"]'),
  (NULL, 'waiter',    'Mesonero',      '["pos.sell","tables.*","orders.read"]'),
  (NULL, 'seller',    'Vendedor',      '["orders.create","customers.write","catalog.read"]'),
  (NULL, 'warehouse', 'Almacén',       '["inventory.*","catalog.read"]'),
  (NULL, 'staff',     'Personal (migrado)', '[]')
ON CONFLICT DO NOTHING;

-- Planes de ejemplo (PRECIOS ILUSTRATIVOS). Producto para negocios medianos y grandes;
-- el catálogo digital sigue siendo el producto de entrada para negocios pequeños.
INSERT INTO plans (code, name, description, features, sort_index) VALUES
  ('tienda', 'Tienda', 'Tienda online con checkout, cobro verificado por banco e inventario',
   '{"max_locations":1,"staff":5,"pos":false,"ecommerce":true,"bank_api":true,"fiscal":"addon","custom_domain":true,"api":false}', 1),
  ('tienda_pos', 'Tienda + POS', 'Omnicanal: tienda online + punto de venta, una sede',
   '{"max_locations":1,"staff":15,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":"addon","custom_domain":true,"api":false}', 2),
  ('multisede', 'Multi-sede', 'Varias tiendas y depósitos: enrutamiento, traslados, devoluciones entre sedes, B2B',
   '{"max_locations":10,"staff":60,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":true,"b2b":true,"custom_domain":true,"api":true}', 3),
  ('enterprise', 'Enterprise', 'Sin límites, API y webhooks, SLA; opción de instancia dedicada',
   '{"max_locations":null,"staff":null,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":true,"b2b":true,"api":true,"dedicated":"optional"}', 4)
ON CONFLICT (code) DO NOTHING;

INSERT INTO plan_prices (plan_id, interval_months, amount_per_month_usd)
SELECT p.id, x.months, x.price
FROM plans p
JOIN (VALUES ('tienda',1,25), ('tienda',12,20),
             ('tienda_pos',1,45),('tienda_pos',12,38),
             ('multisede',1,90),('multisede',12,75)) AS x(code, months, price)
  ON x.code = p.code
ON CONFLICT (plan_id, interval_months) DO NOTHING;
-- Enterprise se cotiza por contrato (sin precio de lista)

-- Componentes globales del page builder
INSERT INTO builder_components (tenant_id, component_type, name, default_props) VALUES
  (NULL, 'hero',          'Portada',               '{"layout":"image-left"}'),
  (NULL, 'product_grid',  'Cuadrícula de productos','{"columns":2,"limit":8,"show_ves":true}'),
  (NULL, 'category_list', 'Categorías',            '{"style":"chips"}'),
  (NULL, 'banner',        'Banner promocional',    '{}'),
  (NULL, 'rate_badge',    'Tasa BCV del día',      '{"position":"header"}'),
  (NULL, 'whatsapp_cta',  'Botón WhatsApp',        '{}'),
  (NULL, 'payment_info',  'Métodos de pago',       '{}'),
  (NULL, 'map',           'Mapa / cómo llegar',    '{}'),
  (NULL, 'faq',           'Preguntas frecuentes',  '{}'),
  (NULL, 'rich_text',     'Texto',                 '{}');

-- Tasas BCV (USD y EUR) — referencia de octubre 2026.
-- En producción las carga un job que consulta el BCV varias veces al día.
-- value_date = "fecha valor"; el BCV la publica la tarde hábil anterior.
INSERT INTO exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, published_at) VALUES
  (NULL,'BCV','USD','VES', 881.06640000, '2026-10-19', '2026-10-19 00:00-04', '2026-10-16 17:00-04'),
  (NULL,'BCV','USD','VES', 881.87690000, '2026-10-20', '2026-10-20 00:00-04', '2026-10-19 17:00-04'),
  (NULL,'BCV','USD','VES', 883.39630000, '2026-10-21', '2026-10-21 00:00-04', '2026-10-20 17:00-04'),
  (NULL,'BCV','EUR','VES', 988.97203073, '2026-10-20', '2026-10-20 00:00-04', '2026-10-19 17:00-04')
ON CONFLICT DO NOTHING;
