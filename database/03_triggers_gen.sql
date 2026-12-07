-- GENERADO por pg2tsql.py: updated_at automático (equivale a trg_*_updated de PostgreSQL)
-- orders e inventory_levels lo estampan dentro de su trigger de negocio (03_triggers.sql).
GO
CREATE OR ALTER TRIGGER dbo.trg_tenants_updated ON dbo.[tenants] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[tenants] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_subscriptions_updated ON dbo.[subscriptions] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[subscriptions] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_users_updated ON dbo.[users] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[users] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_tenant_settings_updated ON dbo.[tenant_settings] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[tenant_settings] t JOIN inserted i ON t.[tenant_id] = i.[tenant_id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_categories_updated ON dbo.[categories] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[categories] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_products_updated ON dbo.[products] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[products] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_product_variants_updated ON dbo.[product_variants] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[product_variants] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_customers_updated ON dbo.[customers] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[customers] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_bank_connections_updated ON dbo.[bank_connections] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[bank_connections] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_carts_updated ON dbo.[carts] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[carts] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_fulfillment_orders_updated ON dbo.[fulfillment_orders] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[fulfillment_orders] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_payment_intents_updated ON dbo.[payment_intents] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[payment_intents] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_fiscal_settings_updated ON dbo.[fiscal_settings] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[fiscal_settings] t JOIN inserted i ON t.[tenant_id] = i.[tenant_id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_storefront_settings_updated ON dbo.[storefront_settings] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[storefront_settings] t JOIN inserted i ON t.[tenant_id] = i.[tenant_id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_themes_updated ON dbo.[themes] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[themes] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_pages_updated ON dbo.[pages] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[pages] t JOIN inserted i ON t.[id] = i.[id];
END
GO
CREATE OR ALTER TRIGGER dbo.trg_custom_blocks_updated ON dbo.[custom_blocks] AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.[custom_blocks] t JOIN inserted i ON t.[id] = i.[id];
END
GO
