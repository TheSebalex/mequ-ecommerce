-- =====================================================================
--  DATOS SEMILLA DE PLATAFORMA (globales, sin tenant). Idempotente.
--  Ejecutar como dueño del esquema (db_owner / rls_bypass), no como rol de la app.
-- =====================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
GO

INSERT INTO dbo.currencies (code, name, symbol, decimals, is_fiat)
SELECT v.code, v.name, v.symbol, v.decimals, v.is_fiat
FROM (VALUES
  (N'VES',  N'Bolívar',               N'Bs.',  2, 1),
  (N'USD',  N'Dólar estadounidense',  N'$',    2, 1),
  (N'EUR',  N'Euro',                  N'€',    2, 1),
  (N'COP',  N'Peso colombiano',       N'COL$', 0, 1),
  (N'USDT', N'Tether (USDT)',         N'USDT', 2, 0)) v(code, name, symbol, decimals, is_fiat)
WHERE NOT EXISTS (SELECT 1 FROM dbo.currencies c WHERE c.code = v.code);
GO

-- Bancos (códigos de 4 dígitos usados en Pago Móvil y transferencias)
INSERT INTO dbo.banks (code, name, short_name, is_active)
SELECT v.code, v.name, v.short_name, v.is_active
FROM (VALUES
  ('0102', N'Banco de Venezuela', N'BDV', 1), ('0104', N'Banco Venezolano de Crédito', N'BVC', 1),
  ('0105', N'Banco Mercantil', N'Mercantil', 1), ('0108', N'BBVA Provincial', N'Provincial', 1),
  ('0114', N'Bancaribe', N'Bancaribe', 1), ('0115', N'Banco Exterior', N'Exterior', 1),
  ('0116', N'Banco Occidental de Descuento (fusionado con BNC)', N'BOD', 0),
  ('0128', N'Banco Caroní', N'Caroní', 1), ('0134', N'Banesco', N'Banesco', 1),
  ('0137', N'Banco Sofitasa', N'Sofitasa', 1), ('0138', N'Banco Plaza', N'Plaza', 1),
  ('0146', N'Bangente', N'Bangente', 1), ('0151', N'BFC Banco Fondo Común', N'BFC', 1),
  ('0156', N'100% Banco', N'100% Banco', 1), ('0157', N'DelSur', N'DelSur', 1),
  ('0163', N'Banco del Tesoro', N'Tesoro', 1), ('0166', N'Banco Agrícola de Venezuela', N'Agrícola', 1),
  ('0168', N'Bancrecer', N'Bancrecer', 1), ('0169', N'R4 Banco Microfinanciero (Mi Banco)', N'R4', 1),
  ('0171', N'Banco Activo', N'Activo', 1), ('0172', N'Bancamiga', N'Bancamiga', 1),
  ('0173', N'Banco Internacional de Desarrollo', N'BID', 1), ('0174', N'Banplus', N'Banplus', 1),
  ('0175', N'Banco Bicentenario', N'Bicentenario', 1), ('0177', N'BANFANB', N'BANFANB', 1),
  ('0191', N'Banco Nacional de Crédito', N'BNC', 1)) v(code, name, short_name, is_active)
WHERE NOT EXISTS (SELECT 1 FROM dbo.banks b WHERE b.code = v.code);
GO

-- Adaptadores de integración. Las capacidades son las publicitadas a oct-2026:
-- CONFIRMARLAS con cada banco al firmar el convenio antes de activar el adaptador.
INSERT INTO dbo.payment_providers (code, name, kind, bank_code, capabilities, is_active)
SELECT v.code, v.name, v.kind, v.bank_code, v.capabilities, v.is_active
FROM (VALUES
  (N'mock',          N'Simulador (desarrollo y pruebas)',                 N'bank',       NULL,   N'["p2c_lookup","c2p","transfer_lookup","statement","webhook","refund"]', 1),
  (N'bdv_api',       N'Banco de Venezuela — conciliación Pago Móvil',     N'bank',       '0102', N'["p2c_lookup"]', 0),
  (N'mercantil_api', N'Mercantil — API de pagos',                         N'bank',       '0105', N'["c2p","card"]', 0),
  (N'bvc_api',       N'Venezolano de Crédito — API',                      N'bank',       '0104', N'["c2p","card"]', 0),
  (N'bnc_api',       N'BNC — API',                                        N'bank',       '0191', N'["c2p","card"]', 0),
  (N'tesoro_api',    N'Banco del Tesoro — BT Pagos',                      N'bank',       '0163', N'["c2p","p2c_lookup"]', 0),
  (N'r4_api',        N'R4 — C2P y validador',                             N'bank',       '0169', N'["c2p","p2c_lookup"]', 0),
  (N'megasoft',      N'Mega Soft — validación multibanco',                N'aggregator', NULL,   N'["p2c_lookup"]', 0),
  (N'binance_pay',   N'Binance Pay',                                      N'crypto',     NULL,   N'["webhook"]', 0)
) v(code, name, kind, bank_code, capabilities, is_active)
WHERE NOT EXISTS (SELECT 1 FROM dbo.payment_providers p WHERE p.code = v.code);
GO

-- Alícuotas de IVA (verificar vigencia con el contador antes de producción)
INSERT INTO dbo.tax_rates (tenant_id, code, name, rate, is_exempt)
SELECT NULL, v.code, v.name, v.rate, v.is_exempt
FROM (VALUES
  (N'G', N'IVA alícuota general',                 16.000, 0),
  (N'R', N'IVA alícuota reducida',                 8.000, 0),
  (N'A', N'IVA general + adicional (suntuarios)', 31.000, 0),
  (N'E', N'Exento / exonerado',                    0.000, 1)) v(code, name, rate, is_exempt)
WHERE NOT EXISTS (SELECT 1 FROM dbo.tax_rates t WHERE t.tenant_id IS NULL AND t.code = v.code AND t.valid_from = '2000-01-01');
GO

-- Roles plantilla (tenant_id NULL). Cada comercio puede crear los suyos.
INSERT INTO dbo.roles (tenant_id, code, name, permissions)
SELECT NULL, v.code, v.name, v.permissions
FROM (VALUES
  (N'owner',     N'Dueño',              N'["*"]'),
  (N'admin',     N'Administrador',      N'["catalog.*","inventory.*","orders.*","pos.*","reports.*","storefront.*","settings.read"]'),
  (N'cashier',   N'Cajero',             N'["pos.sell","pos.open_close","orders.read","customers.write"]'),
  (N'waiter',    N'Mesonero',           N'["pos.sell","tables.*","orders.read"]'),
  (N'seller',    N'Vendedor',           N'["orders.create","customers.write","catalog.read"]'),
  (N'warehouse', N'Almacén',            N'["inventory.*","catalog.read"]'),
  (N'staff',     N'Personal (migrado)', N'[]')) v(code, name, permissions)
WHERE NOT EXISTS (SELECT 1 FROM dbo.roles r WHERE r.tenant_id IS NULL AND r.code = v.code);
GO

-- Planes de ejemplo (PRECIOS ILUSTRATIVOS). Producto para negocios medianos y grandes;
-- el catálogo digital sigue siendo el producto de entrada para negocios pequeños.
INSERT INTO dbo.plans (code, name, description, features, sort_index)
SELECT v.code, v.name, v.description, v.features, v.sort_index
FROM (VALUES
  (N'tienda', N'Tienda', N'Tienda online con checkout, cobro verificado por banco e inventario',
   N'{"max_locations":1,"staff":5,"pos":false,"ecommerce":true,"bank_api":true,"fiscal":"addon","custom_domain":true,"api":false}', 1),
  (N'tienda_pos', N'Tienda + POS', N'Omnicanal: tienda online + punto de venta, una sede',
   N'{"max_locations":1,"staff":15,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":"addon","custom_domain":true,"api":false}', 2),
  (N'multisede', N'Multi-sede', N'Varias tiendas y depósitos: enrutamiento, traslados, devoluciones entre sedes, B2B',
   N'{"max_locations":10,"staff":60,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":true,"b2b":true,"custom_domain":true,"api":true}', 3),
  (N'enterprise', N'Enterprise', N'Sin límites, API y webhooks, SLA; opción de instancia dedicada',
   N'{"max_locations":null,"staff":null,"pos":true,"ecommerce":true,"bank_api":true,"fiscal":true,"b2b":true,"api":true,"dedicated":"optional"}', 4)
) v(code, name, description, features, sort_index)
WHERE NOT EXISTS (SELECT 1 FROM dbo.plans p WHERE p.code = v.code);
GO

INSERT INTO dbo.plan_prices (plan_id, interval_months, amount_per_month_usd)
SELECT p.id, x.months, x.price
FROM dbo.plans p
JOIN (VALUES (N'tienda', 1, 25), (N'tienda', 12, 20),
             (N'tienda_pos', 1, 45), (N'tienda_pos', 12, 38),
             (N'multisede', 1, 90), (N'multisede', 12, 75)) x(code, months, price) ON x.code = p.code
WHERE NOT EXISTS (SELECT 1 FROM dbo.plan_prices pp WHERE pp.plan_id = p.id AND pp.interval_months = x.months);
-- Enterprise se cotiza por contrato (sin precio de lista)
GO

-- Componentes globales del page builder (Craft.js: el tipo coincide con el nombre del componente)
INSERT INTO dbo.builder_components (tenant_id, component_type, name, default_props)
SELECT NULL, v.component_type, v.name, v.default_props
FROM (VALUES
  (N'hero',         N'Portada',                N'{"layout":"image-left"}'),
  (N'product_grid', N'Cuadrícula de productos', N'{"columns":2,"limit":8,"show_ves":true}'),
  (N'category_list',N'Categorías',             N'{"style":"chips"}'),
  (N'banner',       N'Banner promocional',     N'{}'),
  (N'rate_badge',   N'Tasa BCV del día',       N'{"position":"header"}'),
  (N'whatsapp_cta', N'Botón WhatsApp',         N'{}'),
  (N'payment_info', N'Métodos de pago',        N'{}'),
  (N'map',          N'Mapa / cómo llegar',     N'{}'),
  (N'faq',          N'Preguntas frecuentes',   N'{}'),
  (N'rich_text',    N'Texto',                  N'{}')) v(component_type, name, default_props)
WHERE NOT EXISTS (SELECT 1 FROM dbo.builder_components b WHERE b.tenant_id IS NULL AND b.component_type = v.component_type);
GO

-- Tasas BCV (USD y EUR) — referencia de octubre 2026.
-- En producción las carga un job que consulta el BCV varias veces al día.
-- value_date = "fecha valor"; el BCV la publica la tarde hábil anterior.
INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from, published_at)
SELECT NULL, N'BCV', v.base, N'VES', v.rate, v.value_date, v.effective_from, v.published_at
FROM (VALUES
  (N'USD', 881.06640000, CAST('2026-10-19' AS date), CAST('2026-10-19 00:00:00 -04:00' AS datetimeoffset(3)), CAST('2026-10-16 17:00:00 -04:00' AS datetimeoffset(3))),
  (N'USD', 881.87690000, CAST('2026-10-20' AS date), CAST('2026-10-20 00:00:00 -04:00' AS datetimeoffset(3)), CAST('2026-10-19 17:00:00 -04:00' AS datetimeoffset(3))),
  (N'USD', 883.39630000, CAST('2026-10-21' AS date), CAST('2026-10-21 00:00:00 -04:00' AS datetimeoffset(3)), CAST('2026-10-20 17:00:00 -04:00' AS datetimeoffset(3))),
  (N'EUR', 988.97203073, CAST('2026-10-20' AS date), CAST('2026-10-20 00:00:00 -04:00' AS datetimeoffset(3)), CAST('2026-10-19 17:00:00 -04:00' AS datetimeoffset(3)))
) v(base, rate, value_date, effective_from, published_at)
WHERE NOT EXISTS (SELECT 1 FROM dbo.exchange_rates e
                  WHERE e.tenant_id IS NULL AND e.source = N'BCV' AND e.base_currency = v.base
                    AND e.quote_currency = N'VES' AND e.effective_from = v.effective_from);
GO
