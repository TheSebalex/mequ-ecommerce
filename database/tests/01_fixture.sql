-- Datos de prueba: dos comercios.
--   la-arepera: contribuyente especial (IGTF), USD de referencia, tasa BCV, Pago Móvil + efectivo USD
--   ferre:      tasa PERSONALIZADA 905,5, efectivo Bs, producto taladro
-- Se ejecuta como dueño (db_owner) => las políticas RLS no lo limitan.
SET NOCOUNT ON; SET QUOTED_IDENTIFIER ON;
GO
DECLARE @t TABLE (slug nvarchar(60), name nvarchar(100), rif nvarchar(20), id uniqueidentifier DEFAULT NEWID());
INSERT INTO @t (slug, name, rif) VALUES (N'la-arepera', N'La Arepera Feliz', N'J-40123456-7'), (N'ferre', N'Ferretería El Tornillo', N'J-50000000-1');
INSERT INTO dbo.tenants (id, slug, trade_name, legal_name, business_type, rif, status)
SELECT t.id, t.slug, t.name, t.name, CASE t.slug WHEN N'ferre' THEN N'ferreteria' ELSE N'restaurant' END, t.rif, N'active'
FROM @t t WHERE NOT EXISTS (SELECT 1 FROM dbo.tenants x WHERE x.slug = t.slug);

DECLARE @id uniqueidentifier;
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT id FROM dbo.tenants WHERE slug IN (N'la-arepera', N'ferre');
OPEN c; FETCH NEXT FROM c INTO @id;
WHILE @@FETCH_STATUS = 0 BEGIN EXEC dbo.usp_bootstrap_tenant @id; FETCH NEXT FROM c INTO @id; END
CLOSE c; DEALLOCATE c;
GO

-- Usuarios dueños + membresía
INSERT INTO dbo.users (email, username, full_name)
SELECT v.email, v.username, v.full_name FROM (VALUES
  (N'dueno@arepera.test', N'arepera', N'Dueño Arepera'), (N'dueno@ferre.test', N'ferre', N'Dueño Ferre')) v(email, username, full_name)
WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.username = v.username);
INSERT INTO dbo.tenant_members (tenant_id, user_id, role_id, is_owner)
SELECT t.id, u.id, (SELECT id FROM dbo.roles WHERE tenant_id IS NULL AND code = N'owner'), 1
FROM dbo.tenants t JOIN dbo.users u ON u.username = CASE t.slug WHEN N'ferre' THEN N'ferre' ELSE N'arepera' END
WHERE t.slug IN (N'la-arepera', N'ferre')
  AND NOT EXISTS (SELECT 1 FROM dbo.tenant_members m WHERE m.tenant_id = t.id AND m.user_id = u.id);

-- Sede principal
INSERT INTO dbo.locations (tenant_id, code, name, kind)
SELECT t.id, N'PRINCIPAL', N'Sede principal', N'store' FROM dbo.tenants t
WHERE t.slug IN (N'la-arepera', N'ferre') AND NOT EXISTS (SELECT 1 FROM dbo.locations l WHERE l.tenant_id = t.id AND l.code = N'PRINCIPAL');
UPDATE s SET default_location_id = l.id FROM dbo.tenant_settings s JOIN dbo.locations l ON l.tenant_id = s.tenant_id AND l.code = N'PRINCIPAL';

-- La arepera es contribuyente especial; la ferretería usa su tasa
UPDATE dbo.tenant_settings SET is_special_taxpayer = 1 WHERE tenant_id = (SELECT id FROM dbo.tenants WHERE slug = N'la-arepera');
DECLARE @ferre uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'ferre');
UPDATE dbo.tenant_settings SET rate_source = N'custom' WHERE tenant_id = @ferre;
IF NOT EXISTS (SELECT 1 FROM dbo.exchange_rates WHERE tenant_id = @ferre)
  INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from)
  VALUES (@ferre, N'custom', N'USD', N'VES', 905.5, CAST(SYSDATETIMEOFFSET() AS date), DATEADD(day, -1, SYSDATETIMEOFFSET()));

-- Catálogo
DECLARE @arepera uniqueidentifier = (SELECT id FROM dbo.tenants WHERE slug = N'la-arepera');
DECLARE @p TABLE (tenant uniqueidentifier, name nvarchar(100), slug nvarchar(100), sku nvarchar(30), price decimal(20,4), pid uniqueidentifier DEFAULT NEWID(), vid uniqueidentifier DEFAULT NEWID());
INSERT INTO @p (tenant, name, slug, sku, price) VALUES
  (@arepera, N'Reina Pepiada', N'reina-pepiada', N'AREPA-RP', 4.5),
  (@ferre,   N'Taladro 1/2"',  N'taladro-1-2',   N'TAL-12',   45);
INSERT INTO dbo.products (id, tenant_id, name, slug, track_inventory)
SELECT p.pid, p.tenant, p.name, p.slug, 1 FROM @p p WHERE NOT EXISTS (SELECT 1 FROM dbo.products x WHERE x.tenant_id = p.tenant AND x.slug = p.slug);
INSERT INTO dbo.product_variants (id, tenant_id, product_id, sku, price, is_default)
SELECT p.vid, p.tenant, pr.id, p.sku, p.price, 1 FROM @p p JOIN dbo.products pr ON pr.tenant_id = p.tenant AND pr.slug = p.slug
WHERE NOT EXISTS (SELECT 1 FROM dbo.product_variants v WHERE v.product_id = pr.id);
INSERT INTO dbo.product_publications (tenant_id, product_id, channel_id)
SELECT pr.tenant_id, pr.id, sc.id FROM dbo.products pr JOIN dbo.sales_channels sc ON sc.tenant_id = pr.tenant_id AND sc.code IN (N'online_store', N'pos')
WHERE pr.tenant_id IN (@arepera, @ferre) AND NOT EXISTS (SELECT 1 FROM dbo.product_publications pp WHERE pp.product_id = pr.id AND pp.channel_id = sc.id);

-- Stock inicial (solo la arepera; la ferretería lo arma en la prueba omnicanal)
INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity)
SELECT v.tenant_id, v.id, s.default_location_id, N'initial', 100
FROM dbo.product_variants v JOIN dbo.tenant_settings s ON s.tenant_id = v.tenant_id
WHERE v.tenant_id = @arepera AND NOT EXISTS (SELECT 1 FROM dbo.inventory_movements m WHERE m.variant_id = v.id);

-- Métodos de pago
INSERT INTO dbo.payment_methods (tenant_id, name, method_type, currency, igtf_applies, requires_reference, verification_mode)
SELECT x.tenant, x.name, x.type, x.cur, x.igtf, x.ref, x.mode FROM (VALUES
  (@arepera, N'Efectivo USD', N'cash',       N'USD', 1, 0, N'none'),
  (@arepera, N'Pago Móvil',   N'pago_movil', N'VES', 0, 1, N'manual'),
  (@ferre,   N'Efectivo Bs',  N'cash',       N'VES', 0, 0, N'none')) x(tenant, name, type, cur, igtf, ref, mode)
WHERE NOT EXISTS (SELECT 1 FROM dbo.payment_methods pm WHERE pm.tenant_id = x.tenant AND pm.name = x.name);

-- Clientes
INSERT INTO dbo.customers (tenant_id, document_type, document_number, name, email)
SELECT x.tenant, x.dt, x.dn, x.name, x.email FROM (VALUES
  (@arepera, 'V', N'12345678', N'Ana Pérez',  N'ana@test.com'),
  (@arepera, 'V', N'15555555', N'Luis Rojas', N'luis@test.com')) x(tenant, dt, dn, name, email)
WHERE NOT EXISTS (SELECT 1 FROM dbo.customers c WHERE c.tenant_id = x.tenant AND c.document_number = x.dn);
GO
PRINT 'Fixture listo';
GO
