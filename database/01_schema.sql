-- =====================================================================
--  ESQUEMA T-SQL (SQL Server 2019+) — GENERADO por database/tools/pg2tsql.py
--  Origen: implementation/01_schema.sql (PostgreSQL). No editar a mano:
--  cambie el origen y regenere. Requiere BD con collation case-insensitive.
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
GO

-- Funciones auxiliares usadas por CHECK (deben existir antes de las tablas)
CREATE OR ALTER FUNCTION dbo.fn_valid_rif(@rif nvarchar(30)) RETURNS bit
AS
BEGIN
  -- ^[VEJGPC]-?[0-9]{6,9}-?[0-9]?$  => letra + 6..10 dígitos (el último puede ser el verificador)
  DECLARE @s nvarchar(30) = REPLACE(@rif, N'-', N'');
  IF @s IS NULL OR LEN(@s) < 7 RETURN 0;
  IF LEFT(@s, 1) NOT IN (N'V', N'E', N'J', N'G', N'P', N'C') RETURN 0;
  DECLARE @d nvarchar(30) = SUBSTRING(@s, 2, 30);
  IF LEN(@d) NOT BETWEEN 6 AND 10 OR @d LIKE N'%[^0-9]%' RETURN 0;
  RETURN 1;
END
GO
CREATE OR ALTER FUNCTION dbo.fn_json_subset(@arr nvarchar(max), @allowed nvarchar(max)) RETURNS bit
AS
BEGIN
  -- 1 si todos los elementos del arreglo JSON @arr están en el arreglo JSON @allowed
  IF @arr IS NULL RETURN 1;
  IF ISJSON(@arr) = 0 RETURN 0;
  IF EXISTS (SELECT 1 FROM OPENJSON(@arr) a
             WHERE a.[value] NOT IN (SELECT [value] FROM OPENJSON(@allowed))) RETURN 0;
  RETURN 1;
END
GO

-- 1. PLATAFORMA SaaS
-- [CAT currencies] Catálogo global de monedas
CREATE TABLE dbo.[currencies] (
  [code] nvarchar(10) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [symbol] nvarchar(10) NOT NULL,
  [decimals] smallint NOT NULL DEFAULT (2),
  [is_fiat] bit NOT NULL DEFAULT (1),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_currencies PRIMARY KEY CLUSTERED ([code])
);
GO
GO

-- [NUEVO] Bancos del sistema financiero venezolano (código de 4 dígitos)
CREATE TABLE dbo.[banks] (
  [code] char(4) NOT NULL,
  [name] nvarchar(150) NOT NULL,
  [short_name] nvarchar(50) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_banks PRIMARY KEY CLUSTERED ([code])
);
GO
GO

-- [NUEVO] Adaptadores de integración (API de un banco, agregador o pasarela).
-- Las capacidades difieren por banco, por eso se modelan como lista.
CREATE TABLE dbo.[payment_providers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [code] nvarchar(50) NOT NULL,
  [name] nvarchar(150) NOT NULL,
  [kind] nvarchar(20) NOT NULL,
  [bank_code] char(4) NULL,
  [capabilities] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [adapter_version] nvarchar(20) NOT NULL DEFAULT ('1'),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_payment_providers PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_payment_providers_capabilities_json CHECK (ISJSON([capabilities]) = 1),
  CONSTRAINT ck_provider_caps CHECK (dbo.fn_json_subset([capabilities], N'["p2c_lookup","c2p","transfer_lookup","statement","webhook","card","refund"]') = 1),
  CONSTRAINT ck_payment_providers_2 CHECK ([kind] IN ('bank','aggregator','crypto','card_gateway'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_payment_providers_code ON dbo.[payment_providers] ([code]);
GO

-- [CAT billing_types] Planes del SaaS
CREATE TABLE dbo.[plans] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [code] nvarchar(50) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [description] nvarchar(max) NULL,
  [features] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [is_public] bit NOT NULL DEFAULT (1),
  [is_active] bit NOT NULL DEFAULT (1),
  [sort_index] int NOT NULL DEFAULT (0),
  CONSTRAINT pk_plans PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_plans_features_json CHECK (ISJSON([features]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_plans_code ON dbo.[plans] ([code]);
GO

-- [CAT billing_types: n_months, amount_per_month]
CREATE TABLE dbo.[plan_prices] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [plan_id] uniqueidentifier NOT NULL,
  [legacy_code] nvarchar(100) NULL,
  [interval_months] smallint NOT NULL,
  [amount_per_month_usd] decimal(20,4) NOT NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_plan_prices PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_plan_prices_1 CHECK ([interval_months] > 0),
  CONSTRAINT ck_plan_prices_2 CHECK ([amount_per_month_usd] >= 0)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_plan_prices_plan_id_interval_months ON dbo.[plan_prices] ([plan_id], [interval_months]);
CREATE UNIQUE NONCLUSTERED INDEX ux_plan_prices_legacy_code ON dbo.[plan_prices] ([legacy_code]) WHERE [legacy_code] IS NOT NULL;
GO

-- [CAT users (datos del negocio) + FAC tenants] El comercio cliente del SaaS
CREATE TABLE dbo.[tenants] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [legacy_user_id] int NULL,
  [slug] nvarchar(320) NOT NULL,
  [trade_name] nvarchar(255) NOT NULL,
  [legal_name] nvarchar(255) NULL,
  [business_type] nvarchar(50) NULL,
  [rif] nvarchar(20) NULL,
  [fiscal_address] nvarchar(max) NULL,
  [phone] nvarchar(50) NULL,
  [email] nvarchar(320) NULL,
  [timezone] nvarchar(64) NOT NULL DEFAULT ('America/Caracas'),
  [status] nvarchar(20) NOT NULL DEFAULT ('trial'),
  [is_demo] bit NOT NULL DEFAULT (0),
  [onboarding] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [admin_notes] nvarchar(max) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_tenants PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_tenants_onboarding_json CHECK (ISJSON([onboarding]) = 1),
  CONSTRAINT ck_tenants_rif CHECK ([rif] IS NULL OR dbo.fn_valid_rif([rif]) = 1),
  CONSTRAINT ck_tenants_2 CHECK ([status] IN ('trial','active','past_due','suspended','cancelled'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_tenants_legacy_user_id ON dbo.[tenants] ([legacy_user_id]) WHERE [legacy_user_id] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_tenants_slug ON dbo.[tenants] ([slug]);
GO

-- [FAC tenants.domain] Subdominio propio + dominios personalizados
CREATE TABLE dbo.[tenant_domains] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [hostname] nvarchar(320) NOT NULL,
  [kind] nvarchar(20) NOT NULL DEFAULT ('subdomain'),
  [is_primary] bit NOT NULL DEFAULT (0),
  [verified_at] datetimeoffset(3) NULL,
  [ssl_status] nvarchar(20) NOT NULL DEFAULT ('pending'),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [status] nvarchar(20) NOT NULL DEFAULT ('pending'),
  [cf_id] nvarchar(100) NULL,
  [cf_ssl_status] nvarchar(40) NULL,
  [ownership_txt_name] nvarchar(255) NULL,
  [ownership_txt_value] nvarchar(255) NULL,
  [failed_checks] int NOT NULL DEFAULT (0),
  [last_error] nvarchar(255) NULL,
  [last_checked_at] datetimeoffset(3) NULL,
  [notified_status] nvarchar(20) NULL,
  CONSTRAINT pk_tenant_domains PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_tenant_domains_1 CHECK ([kind] IN ('subdomain','custom')),
  CONSTRAINT ck_tenant_domains_2 CHECK ([ssl_status] IN ('pending','active','failed')),
  CONSTRAINT ck_tenant_domains_3 CHECK ([status] IN ('pending','active','error','disabled'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_tenant_domains_hostname ON dbo.[tenant_domains] ([hostname]);
CREATE UNIQUE NONCLUSTERED INDEX ux_tenant_domains_primary ON dbo.[tenant_domains] ([tenant_id]) WHERE [is_primary] = 1;
CREATE NONCLUSTERED INDEX ix_tenant_domains_due ON dbo.[tenant_domains] ([status], [last_checked_at]);
GO

-- [CAT users.start/end_billing_date, free_trial_active, billing_type_unique]
CREATE TABLE dbo.[subscriptions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [plan_price_id] uniqueidentifier NOT NULL,
  [status] nvarchar(20) NOT NULL DEFAULT ('trialing'),
  [trial_ends_at] datetimeoffset(3) NULL,
  [current_period_start] datetimeoffset(3) NOT NULL,
  [current_period_end] datetimeoffset(3) NOT NULL,
  [cancel_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_subscriptions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_subscriptions_1 CHECK ([status] IN ('trialing','active','past_due','cancelled','expired'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_subscriptions_live ON dbo.[subscriptions] ([tenant_id]) WHERE [status] IN ('trialing','active','past_due');
GO

-- 2. IDENTIDAD Y ACCESO
-- [CAT users (credenciales) + CAT sub_users + FAC users] Identidad global
CREATE TABLE dbo.[users] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [legacy_user_id] int NULL,
  [legacy_sub_user_id] int NULL,
  [email] nvarchar(320) NULL,
  [username] nvarchar(320) NULL,
  [password_hash] nvarchar(500) NULL,
  [full_name] nvarchar(255) NOT NULL,
  [phone] nvarchar(50) NULL,
  [email_verified_at] datetimeoffset(3) NULL,
  [is_platform_admin] bit NOT NULL DEFAULT (0),
  [is_active] bit NOT NULL DEFAULT (1),
  [last_login_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_users PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_users_login CHECK ([email] IS NOT NULL OR [username] IS NOT NULL)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_users_legacy_user_id ON dbo.[users] ([legacy_user_id]) WHERE [legacy_user_id] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_users_legacy_sub_user_id ON dbo.[users] ([legacy_sub_user_id]) WHERE [legacy_sub_user_id] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_users_email ON dbo.[users] ([email]) WHERE [email] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_users_username ON dbo.[users] ([username]) WHERE [username] IS NOT NULL;
GO

-- [CAT users.email_verification_*, password_reset_*] Tokens fuera de users
CREATE TABLE dbo.[auth_tokens] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [user_id] uniqueidentifier NOT NULL,
  [purpose] nvarchar(30) NOT NULL,
  [token_hash] nvarchar(255) NOT NULL,
  [expires_at] datetimeoffset(3) NOT NULL,
  [used_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_auth_tokens PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_auth_tokens_1 CHECK ([purpose] IN ('email_verification','password_reset','magic_link','invite'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_auth_tokens_token_hash ON dbo.[auth_tokens] ([token_hash]);
GO

-- [FAC roles] tenant_id NULL = rol de sistema (plantilla)
CREATE TABLE dbo.[roles] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [code] nvarchar(50) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [permissions] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_roles PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_roles_permissions_json CHECK (ISJSON([permissions]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_roles_tenant_id_code ON dbo.[roles] ([tenant_id], [code]);
GO

-- [CAT sub_users + relación dueño] Pertenencia usuario <-> comercio
CREATE TABLE dbo.[tenant_members] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [user_id] uniqueidentifier NOT NULL,
  [role_id] uniqueidentifier NULL,
  [is_owner] bit NOT NULL DEFAULT (0),
  [pos_pin_hash] nvarchar(255) NULL,
  [extra_permissions] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [is_active] bit NOT NULL DEFAULT (1),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_tenant_members PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_tenant_members_extra_permissions_json CHECK (ISJSON([extra_permissions]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_tenant_members_tenant_id_user_id ON dbo.[tenant_members] ([tenant_id], [user_id]);
GO

-- [FAC audit_logs] Particionar por mes cuando crezca
CREATE TABLE dbo.[audit_logs] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NULL,
  [user_id] uniqueidentifier NULL,
  [action] nvarchar(50) NOT NULL,
  [entity] nvarchar(100) NOT NULL,
  [entity_id] nvarchar(100) NOT NULL,
  [old_data] nvarchar(max) NULL,
  [new_data] nvarchar(max) NULL,
  [ip_address] varchar(45) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_audit_logs PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_audit_logs_old_data_json CHECK (ISJSON([old_data]) = 1),
  CONSTRAINT ck_audit_logs_new_data_json CHECK (ISJSON([new_data]) = 1)
);
GO
CREATE NONCLUSTERED INDEX ix_audit_tenant_time ON dbo.[audit_logs] ([tenant_id], [created_at] DESC);
GO

-- 3. CONFIGURACIÓN DEL COMERCIO, MONEDA E IMPUESTOS
-- [CAT users: currency, custom_rate, hide_bs_prices, allow_sales_without_stock,
-- tables_enabled, print_only_in_progress, ticket_show_prices ...]
CREATE TABLE dbo.[tenant_settings] (
  [tenant_id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [pricing_currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [settlement_currency] nvarchar(10) NOT NULL DEFAULT ('VES'),
  [rate_source] nvarchar(20) NOT NULL DEFAULT ('BCV'),
  [ves_rounding_step] decimal(20,2) NOT NULL DEFAULT (0.01),
  [prices_include_tax] bit NOT NULL DEFAULT (1),
  [show_ves_prices] bit NOT NULL DEFAULT (1),
  [is_special_taxpayer] bit NOT NULL DEFAULT (0),
  [igtf_rate] decimal(6,3) NOT NULL DEFAULT (3.000),
  [allow_sales_without_stock] bit NOT NULL DEFAULT (0),
  [reservation_minutes] int NOT NULL DEFAULT (30),
  [tables_enabled] bit NOT NULL DEFAULT (0),
  [kitchen_print_only_in_progress] bit NOT NULL DEFAULT (1),
  [ticket_show_prices] bit NOT NULL DEFAULT (1),
  [default_location_id] uniqueidentifier NULL,
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_tenant_settings PRIMARY KEY CLUSTERED ([tenant_id]),
  CONSTRAINT ck_tenant_settings_1 CHECK ([rate_source] IN ('BCV','custom'))
);
GO
GO

-- [CAT rates + FAC exchange_rates]
-- tenant_id NULL  => tasa oficial global (BCV), una sola carga para todos
-- tenant_id <> NULL => tasa personalizada del comercio (CAT users.custom_rate)
CREATE TABLE dbo.[exchange_rates] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [source] nvarchar(20) NOT NULL,
  [base_currency] nvarchar(10) NOT NULL,
  [quote_currency] nvarchar(10) NOT NULL DEFAULT ('VES'),
  [rate] decimal(20,8) NOT NULL,
  [value_date] date NOT NULL,
  [effective_from] datetimeoffset(3) NOT NULL,
  [published_at] datetimeoffset(3) NULL,
  [fetched_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [created_by] uniqueidentifier NULL,
  CONSTRAINT pk_exchange_rates PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_rates_scope CHECK ((CASE WHEN [source] = 'custom' THEN 1 ELSE 0 END) = (CASE WHEN [tenant_id] IS NOT NULL THEN 1 ELSE 0 END)),
  CONSTRAINT ck_exchange_rates_2 CHECK ([source] IN ('BCV','custom','bank')),
  CONSTRAINT ck_exchange_rates_3 CHECK ([rate] > 0)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_exchange_rates_tenant_id_source_base_currency_quote_currency_effective_from ON dbo.[exchange_rates] ([tenant_id], [source], [base_currency], [quote_currency], [effective_from]);
CREATE NONCLUSTERED INDEX ix_rates_lookup ON dbo.[exchange_rates] ([base_currency], [quote_currency], [source], [tenant_id], [effective_from] DESC);
GO

-- [FAC products.tax_rate] Alícuotas de IVA. tenant_id NULL = sistema
CREATE TABLE dbo.[tax_rates] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [code] nvarchar(10) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [rate] decimal(6,3) NOT NULL,
  [is_exempt] bit NOT NULL DEFAULT (0),
  [valid_from] date NOT NULL DEFAULT ('2000-01-01'),
  [valid_to] date NULL,
  CONSTRAINT pk_tax_rates PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_tax_rates_1 CHECK ([rate] >= 0)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_tax_rates_tenant_id_code_valid_from ON dbo.[tax_rates] ([tenant_id], [code], [valid_from]);
GO

-- 4. MEDIOS Y SEDES
-- [CAT images]
CREATE TABLE dbo.[media] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [kind] nvarchar(20) NOT NULL DEFAULT ('image'),
  [storage_key] nvarchar(500) NOT NULL,
  [mime_type] nvarchar(100) NULL,
  [width] int NULL,
  [height] int NULL,
  [size_bytes] bigint NULL,
  [alt_text] nvarchar(255) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_media PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_media_1 CHECK ([kind] IN ('image','video','file'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_media_tenant_id_legacy_id ON dbo.[media] ([tenant_id], [legacy_id]) WHERE [legacy_id] IS NOT NULL;
GO

-- [CAT billing] Pagos de la suscripción del comercio al SaaS
CREATE TABLE dbo.[subscription_payments] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [subscription_id] uniqueidentifier NULL,
  [plan_price_id] uniqueidentifier NULL,
  [legacy_id] int NULL,
  [amount_usd] decimal(20,4) NOT NULL,
  [currency_paid] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [amount_paid] decimal(20,4) NOT NULL,
  [exchange_rate] decimal(20,8) NULL,
  [method] nvarchar(30) NOT NULL,
  [reference] nvarchar(100) NULL,
  [proof_media_id] uniqueidentifier NULL,
  [status] nvarchar(20) NOT NULL DEFAULT ('pending'),
  [period_months] smallint NULL,
  [reviewed_by] uniqueidentifier NULL,
  [paid_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [reviewed_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_subscription_payments PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_subscription_payments_1 CHECK ([status] IN ('pending','approved','rejected','refunded'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_subscription_payments_legacy_id ON dbo.[subscription_payments] ([legacy_id]) WHERE [legacy_id] IS NOT NULL;
GO

-- [CAT billing_reminders]
CREATE TABLE dbo.[subscription_reminders] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [kind] nvarchar(10) NOT NULL,
  [end_date] date NOT NULL,
  [channel] nvarchar(20) NOT NULL DEFAULT ('email'),
  [sent_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_subscription_reminders PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_subscription_reminders_tenant_id_kind_end_date ON dbo.[subscription_reminders] ([tenant_id], [kind], [end_date]);
GO

-- [CAT branches + FAC inventory_locations] Tiendas, depósitos, puntos de retiro
CREATE TABLE dbo.[locations] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_branch_id] int NULL,
  [code] nvarchar(20) NULL,
  [name] nvarchar(255) NOT NULL,
  [kind] nvarchar(20) NOT NULL DEFAULT ('store'),
  [address] nvarchar(max) NULL,
  [city] nvarchar(100) NULL,
  [state] nvarchar(100) NULL,
  [phone] nvarchar(50) NULL,
  [latitude] decimal(9,6) NULL,
  [longitude] decimal(9,6) NULL,
  [sells_in_person] bit NOT NULL DEFAULT (1),
  [fulfills_online] bit NOT NULL DEFAULT (1),
  [ships_orders] bit NOT NULL DEFAULT (1),
  [local_delivery] bit NOT NULL DEFAULT (0),
  [is_pickup_point] bit NOT NULL DEFAULT (1),
  [pickup_ready_minutes] int NOT NULL DEFAULT (60),
  [routing_priority] int NOT NULL DEFAULT (100),
  [is_active] bit NOT NULL DEFAULT (1),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_locations PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_locations_1 CHECK ([kind] IN ('store','warehouse','virtual'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_locations_tenant_id_code ON dbo.[locations] ([tenant_id], [code]) WHERE [code] IS NOT NULL;
GO

-- [NUEVO] Canales de venta (Shopify: "sales channels"). Un producto se publica
-- por canal; el pedido registra en qué canal se originó.
CREATE TABLE dbo.[sales_channels] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [code] nvarchar(20) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_sales_channels PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_sales_channels_1 CHECK ([code] IN
             ('online_store','pos','whatsapp','b2b','marketplace','api'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_sales_channels_tenant_id_code ON dbo.[sales_channels] ([tenant_id], [code]);
GO

-- [NUEVO] Staff por sede (Shopify POS: el personal se asigna a ubicaciones)
CREATE TABLE dbo.[member_locations] (
  [tenant_id] uniqueidentifier NOT NULL,
  [member_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [role_id] uniqueidentifier NULL,
  CONSTRAINT pk_member_locations PRIMARY KEY CLUSTERED ([member_id], [location_id])
);
GO
GO

-- 5. CATÁLOGO
CREATE TABLE dbo.[brands] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [name] nvarchar(150) NOT NULL,
  [slug] nvarchar(320) NOT NULL,
  [logo_id] uniqueidentifier NULL,
  CONSTRAINT pk_brands PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_brands_tenant_id_slug ON dbo.[brands] ([tenant_id], [slug]);
GO

-- [CAT categories + FAC categories(parent_id)]
CREATE TABLE dbo.[categories] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [parent_id] uniqueidentifier NULL,
  [name] nvarchar(255) NOT NULL,
  [slug] nvarchar(320) NOT NULL,
  [description] nvarchar(max) NULL,
  [icon] nvarchar(50) NULL,
  [image_id] uniqueidentifier NULL,
  [sort_order] int NOT NULL DEFAULT (0),
  [is_featured] bit NOT NULL DEFAULT (0),
  [is_visible] bit NOT NULL DEFAULT (1),
  [seo_title] nvarchar(70) NULL,
  [seo_description] nvarchar(170) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_categories PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_categories_tenant_id_slug ON dbo.[categories] ([tenant_id], [slug]);
CREATE UNIQUE NONCLUSTERED INDEX ux_categories_tenant_id_legacy_id ON dbo.[categories] ([tenant_id], [legacy_id]) WHERE [legacy_id] IS NOT NULL;
GO

-- [CAT menu_items + FAC products] Ficha comercial (lo que se ve)
CREATE TABLE dbo.[products] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [kind] nvarchar(20) NOT NULL DEFAULT ('simple'),
  [name] nvarchar(255) NOT NULL,
  [slug] nvarchar(320) NOT NULL,
  [description] nvarchar(max) NULL,
  [short_description] nvarchar(500) NULL,
  [brand_id] uniqueidentifier NULL,
  [primary_category_id] uniqueidentifier NULL,
  [tax_rate_id] uniqueidentifier NULL,
  [unit] nvarchar(10) NOT NULL DEFAULT ('unit'),
  [is_weighable] bit NOT NULL DEFAULT (0),
  [track_inventory] bit NOT NULL DEFAULT (0),
  [status] nvarchar(10) NOT NULL DEFAULT ('active'),
  [seo_title] nvarchar(70) NULL,
  [seo_description] nvarchar(170) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [deleted_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_products PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_products_1 CHECK ([kind] IN ('simple','variable','service','combo')),
  CONSTRAINT ck_products_2 CHECK ([status] IN ('draft','active','archived'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_products_tenant_id_slug ON dbo.[products] ([tenant_id], [slug]);
CREATE UNIQUE NONCLUSTERED INDEX ux_products_tenant_id_legacy_id ON dbo.[products] ([tenant_id], [legacy_id]) WHERE [legacy_id] IS NOT NULL;
CREATE NONCLUSTERED INDEX ix_products_name ON dbo.[products] ([tenant_id], [name]);
CREATE NONCLUSTERED INDEX ix_products_tenant_cat ON dbo.[products] ([tenant_id], [primary_category_id]) WHERE [deleted_at] IS NULL;
GO

-- [NUEVO] Publicación por canal (Shopify: "product availability by sales channel").
-- Un solo catálogo; cada canal decide qué muestra y desde cuándo.
CREATE TABLE dbo.[product_publications] (
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [channel_id] uniqueidentifier NOT NULL,
  [published_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_product_publications PRIMARY KEY CLUSTERED ([product_id], [channel_id])
);
GO
GO

-- [FAC product_variants + CAT menu_items.price/barcode]
-- Todo producto tiene >= 1 variante (la "default"). Stock, precio y SKU viven aquí.
CREATE TABLE dbo.[product_variants] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [sku] nvarchar(64) NULL,
  [barcode] nvarchar(32) NULL,
  [name] nvarchar(255) NULL,
  [attributes] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [price] decimal(20,4) NOT NULL,
  [compare_at_price] decimal(20,4) NULL,
  [cost] decimal(20,4) NULL,
  [weight_grams] int NULL,
  [is_default] bit NOT NULL DEFAULT (0),
  [is_active] bit NOT NULL DEFAULT (1),
  [sort_index] int NOT NULL DEFAULT (0),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_product_variants PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_product_variants_attributes_json CHECK (ISJSON([attributes]) = 1),
  CONSTRAINT ck_product_variants_1 CHECK ([price] >= 0)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_variants_sku ON dbo.[product_variants] ([tenant_id], [sku]) WHERE [sku] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_variants_barcode ON dbo.[product_variants] ([tenant_id], [barcode]) WHERE [barcode] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_variants_default ON dbo.[product_variants] ([product_id]) WHERE [is_default] = 1;
GO

-- [CAT menu_items_categories]
CREATE TABLE dbo.[product_categories] (
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [category_id] uniqueidentifier NOT NULL,
  [sort_index] int NOT NULL DEFAULT (0),
  CONSTRAINT pk_product_categories PRIMARY KEY CLUSTERED ([product_id], [category_id])
);
GO
GO

-- [CAT menu_items_images + menu_items.image_id]
CREATE TABLE dbo.[product_media] (
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [media_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NULL,
  [sort_index] int NOT NULL DEFAULT (0),
  CONSTRAINT pk_product_media PRIMARY KEY CLUSTERED ([product_id], [media_id])
);
GO
GO

-- [CAT options] Grupos de modificadores reutilizables ("Término", "Extras", "Salsas")
CREATE TABLE dbo.[modifier_groups] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [name] nvarchar(150) NOT NULL,
  [selection] nvarchar(10) NOT NULL DEFAULT ('single'),
  [min_select] int NOT NULL DEFAULT (0),
  [max_select] int NULL,
  [price_mode] nvarchar(10) NOT NULL DEFAULT ('none'),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_modifier_groups PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_modifier_groups_1 CHECK ([selection] IN ('single','multiple')),
  CONSTRAINT ck_modifier_groups_2 CHECK ([price_mode] IN ('none','add','replace'))
);
GO
GO

-- [CAT option_values + CAT extras]
CREATE TABLE dbo.[modifier_options] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [group_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [legacy_source] nvarchar(20) NULL,
  [name] nvarchar(150) NOT NULL,
  [price_delta] decimal(20,4) NOT NULL DEFAULT (0),
  [linked_variant_id] uniqueidentifier NULL,
  [sort_index] int NOT NULL DEFAULT (0),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_modifier_options PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- [CAT options.menu_item_id / extras.menu_item_id] N:M producto <-> grupo
CREATE TABLE dbo.[product_modifier_groups] (
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [group_id] uniqueidentifier NOT NULL,
  [sort_index] int NOT NULL DEFAULT (0),
  CONSTRAINT pk_product_modifier_groups PRIMARY KEY CLUSTERED ([product_id], [group_id])
);
GO
GO

-- [NUEVO] Listas de precio: mayorista, delivery, por zona/vendedor
CREATE TABLE dbo.[price_lists] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [channel] nvarchar(20) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_price_lists PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_price_lists_tenant_id_name ON dbo.[price_lists] ([tenant_id], [name]);
GO

CREATE TABLE dbo.[price_list_items] (
  [tenant_id] uniqueidentifier NOT NULL,
  [price_list_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [price] decimal(20,4) NOT NULL,
  [min_quantity] decimal(14,3) NOT NULL DEFAULT (1),
  CONSTRAINT pk_price_list_items PRIMARY KEY CLUSTERED ([price_list_id], [variant_id], [min_quantity]),
  CONSTRAINT ck_price_list_items_1 CHECK ([price] >= 0)
);
GO
GO

-- [CAT promotions] (menu_items como texto -> tabla promotion_targets)
CREATE TABLE dbo.[promotions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [name] nvarchar(150) NOT NULL,
  [coupon_code] nvarchar(320) NULL,
  [discount_type] nvarchar(10) NOT NULL DEFAULT ('percent'),
  [value] decimal(20,4) NOT NULL,
  [applies_to] nvarchar(20) NOT NULL DEFAULT ('items'),
  [channels] nvarchar(max) NULL,
  [min_order_amount] decimal(20,4) NULL,
  [usage_limit] int NULL,
  [starts_at] datetimeoffset(3) NULL,
  [ends_at] datetimeoffset(3) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_promotions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_promotions_channels_json CHECK (ISJSON([channels]) = 1),
  CONSTRAINT ck_promotions_1 CHECK ([discount_type] IN ('percent','amount')),
  CONSTRAINT ck_promotions_2 CHECK ([value] >= 0),
  CONSTRAINT ck_promotions_3 CHECK ([applies_to] IN ('all','items','order'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_promotions_tenant_id_coupon_code ON dbo.[promotions] ([tenant_id], [coupon_code]) WHERE [coupon_code] IS NOT NULL;
GO

CREATE TABLE dbo.[promotion_targets] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [promotion_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NULL,
  [category_id] uniqueidentifier NULL,
  CONSTRAINT pk_promotion_targets PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_promo_target CHECK ((CASE WHEN [product_id] IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN [category_id] IS NOT NULL THEN 1 ELSE 0 END) = 1)
);
GO
GO

-- 6. INVENTARIO (libro mayor de movimientos + saldos)
-- [CAT inventory + FAC inventory_levels] Saldo por variante y sede con los
-- estados de Shopify:  on_hand = available + committed + unavailable
-- committed   = apartado para pedidos sin despachar (inventory_commitments)
-- unavailable = damaged + quality_control + safety_stock
-- incoming    = en camino (traslados y órdenes de compra) -> vista v_inventory
-- on_hand baja cuando se DESPACHA (fulfillment), no cuando se vende.
CREATE TABLE dbo.[inventory_levels] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [on_hand] decimal(14,3) NOT NULL DEFAULT (0),
  [committed] decimal(14,3) NOT NULL DEFAULT (0),
  [damaged] decimal(14,3) NOT NULL DEFAULT (0),
  [quality_control] decimal(14,3) NOT NULL DEFAULT (0),
  [safety_stock] decimal(14,3) NOT NULL DEFAULT (0),
  [available] AS (CAST(on_hand - committed - damaged - quality_control - safety_stock AS decimal(14,3))) PERSISTED,
  [min_qty] decimal(14,3) NULL,
  [reorder_qty] decimal(14,3) NULL,
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_inventory_levels PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_inventory_levels_variant_id_location_id ON dbo.[inventory_levels] ([variant_id], [location_id]);
CREATE NONCLUSTERED INDEX ix_levels_available ON dbo.[inventory_levels] ([tenant_id], [variant_id], [available]);
GO

-- [FAC inventory_batches] Lotes y vencimientos (farmacias, alimentos)
CREATE TABLE dbo.[inventory_lots] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [lot_number] nvarchar(64) NOT NULL,
  [expires_on] date NULL,
  [quantity] decimal(14,3) NOT NULL DEFAULT (0),
  CONSTRAINT pk_inventory_lots PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_inventory_lots_variant_id_location_id_lot_number ON dbo.[inventory_lots] ([variant_id], [location_id], [lot_number]);
GO

-- [CAT inventory_entries.supplier -> tabla]
CREATE TABLE dbo.[suppliers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [rif] nvarchar(20) NULL,
  [name] nvarchar(255) NOT NULL,
  [phone] nvarchar(50) NULL,
  [email] nvarchar(320) NULL,
  [notes] nvarchar(max) NULL,
  CONSTRAINT pk_suppliers PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_suppliers_tenant_id_name ON dbo.[suppliers] ([tenant_id], [name]);
GO

-- [NUEVO] Órdenes de compra (Shopify: purchase orders). Lo pedido y no recibido = incoming.
CREATE TABLE dbo.[purchase_orders] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [number] nvarchar(30) NOT NULL,
  [supplier_id] uniqueidentifier NOT NULL,
  [destination_id] uniqueidentifier NOT NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('draft'),
  [currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [expected_at] date NULL,
  [payment_terms_days] int NULL,
  [notes] nvarchar(max) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_purchase_orders PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_purchase_orders_1 CHECK ([status] IN ('draft','ordered','partial','received','cancelled'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_purchase_orders_tenant_id_number ON dbo.[purchase_orders] ([tenant_id], [number]);
GO

CREATE TABLE dbo.[purchase_order_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [purchase_order_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [quantity_ordered] decimal(14,3) NOT NULL,
  [quantity_received] decimal(14,3) NOT NULL DEFAULT (0),
  [unit_cost] decimal(20,4) NULL,
  CONSTRAINT pk_purchase_order_lines PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_purchase_order_lines_1 CHECK ([quantity_ordered] > 0)
);
GO
GO

-- [CAT inventory_entries] Compras / recepciones de mercancía
CREATE TABLE dbo.[purchase_receipts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [purchase_order_id] uniqueidentifier NULL,
  [supplier_id] uniqueidentifier NULL,
  [location_id] uniqueidentifier NOT NULL,
  [supplier_invoice_number] nvarchar(100) NULL,
  [supplier_control_number] nvarchar(100) NULL,
  [description] nvarchar(500) NULL,
  [currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [exchange_rate] decimal(20,8) NULL,
  [subtotal] decimal(20,4) NULL,
  [tax_total] decimal(20,4) NULL,
  [total] decimal(20,4) NULL,
  [received_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [created_by] uniqueidentifier NULL,
  CONSTRAINT pk_purchase_receipts PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- [CAT inventory_entries_line]
CREATE TABLE dbo.[purchase_receipt_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [receipt_id] uniqueidentifier NOT NULL,
  [po_line_id] uniqueidentifier NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [unit_cost] decimal(20,4) NULL,
  [lot_number] nvarchar(64) NULL,
  [expires_on] date NULL,
  CONSTRAINT pk_purchase_receipt_lines PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_purchase_receipt_lines_1 CHECK ([quantity] > 0)
);
GO
GO

-- [CAT inventory_adjustments + inventory_outputs + entradas] Kardex único
-- quantity con signo (+ entra, - sale) cambia on_hand. unavailable_delta mueve
-- unidades hacia/desde un estado no vendible sin cambiar on_hand necesariamente
-- (ej. devolución dañada: quantity +1, unavailable_reason damaged, delta +1).
CREATE TABLE dbo.[inventory_movements] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [lot_id] uniqueidentifier NULL,
  [movement_type] nvarchar(20) NOT NULL,
  [quantity] decimal(14,3) NOT NULL DEFAULT (0),
  [unavailable_reason] nvarchar(15) NULL,
  [unavailable_delta] decimal(14,3) NOT NULL DEFAULT (0),
  [unit_cost] decimal(20,4) NULL,
  [reference_type] nvarchar(30) NULL,
  [reference_id] uniqueidentifier NULL,
  [reason] nvarchar(255) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_inventory_movements PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_movement_nonzero CHECK ([quantity] <> 0 OR [unavailable_delta] <> 0),
  CONSTRAINT ck_movement_reason CHECK ((CASE WHEN [unavailable_delta] = 0 THEN 1 ELSE 0 END) = (CASE WHEN [unavailable_reason] IS NULL THEN 1 ELSE 0 END)),
  CONSTRAINT ck_inventory_movements_3 CHECK ([movement_type] IN
                  ('initial','purchase','sale','return','adjustment','waste','count',
                   'transfer_out','transfer_in','production','consumption','state_change')),
  CONSTRAINT ck_inventory_movements_4 CHECK ([unavailable_reason] IN ('damaged','quality_control'))
);
GO
CREATE NONCLUSTERED INDEX ix_movements_variant ON dbo.[inventory_movements] ([tenant_id], [variant_id], [created_at] DESC);
CREATE NONCLUSTERED INDEX ix_movements_ref ON dbo.[inventory_movements] ([reference_type], [reference_id]);
GO

-- [NUEVO] Traslados entre sedes (Shopify: transfers). En tránsito = incoming en destino.
CREATE TABLE dbo.[stock_transfers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [number] nvarchar(30) NOT NULL,
  [origin_id] uniqueidentifier NOT NULL,
  [destination_id] uniqueidentifier NOT NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('draft'),
  [reason] nvarchar(20) NOT NULL DEFAULT ('replenishment'),
  [order_id] uniqueidentifier NULL,
  [shipped_at] datetimeoffset(3) NULL,
  [received_at] datetimeoffset(3) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_stock_transfers PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_transfer_locations CHECK ([origin_id] <> [destination_id]),
  CONSTRAINT ck_stock_transfers_2 CHECK ([status] IN ('draft','in_transit','received','cancelled')),
  CONSTRAINT ck_stock_transfers_3 CHECK ([reason] IN ('replenishment','pickup_order','rebalance','return_to_warehouse'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_stock_transfers_tenant_id_number ON dbo.[stock_transfers] ([tenant_id], [number]);
GO

CREATE TABLE dbo.[stock_transfer_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [transfer_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [quantity_received] decimal(14,3) NOT NULL DEFAULT (0),
  CONSTRAINT pk_stock_transfer_lines PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_stock_transfer_lines_1 CHECK ([quantity] > 0)
);
GO
GO

-- [NUEVO] Conteos cíclicos / toma de inventario por sede
CREATE TABLE dbo.[inventory_counts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('counting'),
  [scope] nvarchar(100) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [applied_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_inventory_counts PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_inventory_counts_1 CHECK ([status] IN ('counting','applied','cancelled'))
);
GO
GO

CREATE TABLE dbo.[inventory_count_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [count_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [expected] decimal(14,3) NULL,
  [counted] decimal(14,3) NULL,
  CONSTRAINT pk_inventory_count_lines PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_inventory_count_lines_count_id_variant_id ON dbo.[inventory_count_lines] ([count_id], [variant_id]);
GO

-- 7. COMERCIAL: vendedores, zonas, clientes
-- [FAC sales_zones]
CREATE TABLE dbo.[sales_zones] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [name] nvarchar(100) NOT NULL,
  CONSTRAINT pk_sales_zones PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_sales_zones_tenant_id_name ON dbo.[sales_zones] ([tenant_id], [name]);
GO

-- [FAC sales_agents] (CAT orders.seller_id -> sub_user)
CREATE TABLE dbo.[sales_agents] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [member_id] uniqueidentifier NOT NULL,
  [zone_id] uniqueidentifier NULL,
  [commission_rate] decimal(6,3) NOT NULL DEFAULT (0),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_sales_agents PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_sales_agents_tenant_id_member_id ON dbo.[sales_agents] ([tenant_id], [member_id]);
GO

-- [CAT deliveries] Zonas y tarifas de delivery
CREATE TABLE dbo.[delivery_zones] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [location_id] uniqueidentifier NULL,
  [name] nvarchar(100) NOT NULL,
  [fee] decimal(20,4) NOT NULL DEFAULT (0),
  [min_order] decimal(20,4) NULL,
  [eta_minutes] int NULL,
  [area_geojson] nvarchar(max) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_delivery_zones PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_delivery_zones_area_geojson_json CHECK (ISJSON([area_geojson]) = 1)
);
GO
GO

-- [FAC customers + CAT orders.client_name/client_document]
CREATE TABLE dbo.[customers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [document_type] char(1) NULL,
  [document_number] nvarchar(20) NULL,
  [name] nvarchar(255) NOT NULL,
  [email] nvarchar(320) NULL,
  [phone] nvarchar(50) NULL,
  [whatsapp_opt_in] bit NOT NULL DEFAULT (0),
  [fiscal_address] nvarchar(max) NULL,
  [is_special_taxpayer] bit NOT NULL DEFAULT (0),
  [customer_kind] nvarchar(10) NOT NULL DEFAULT ('person'),
  [payment_terms_days] int NULL,
  [credit_limit] decimal(20,4) NULL,
  [tags] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [accepts_marketing] bit NOT NULL DEFAULT (0),
  [default_sales_agent_id] uniqueidentifier NULL,
  [price_list_id] uniqueidentifier NULL,
  [wallet_balance] decimal(20,4) NOT NULL DEFAULT (0),
  [password_hash] nvarchar(500) NULL,
  [last_login_at] datetimeoffset(3) NULL,
  [notes] nvarchar(max) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_customers PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_customers_tags_json CHECK (ISJSON([tags]) = 1),
  CONSTRAINT ck_customers_1 CHECK ([document_type] IN ('V','E','J','G','P','C')),
  CONSTRAINT ck_customers_2 CHECK ([customer_kind] IN ('person','company'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_customers_doc ON dbo.[customers] ([tenant_id], [document_type], [document_number]) WHERE [document_number] IS NOT NULL;
CREATE NONCLUSTERED INDEX ix_customers_phone ON dbo.[customers] ([tenant_id], [phone]);
GO

CREATE TABLE dbo.[customer_addresses] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [customer_id] uniqueidentifier NOT NULL,
  [label] nvarchar(50) NULL,
  [address_line] nvarchar(max) NOT NULL,
  [reference_point] nvarchar(255) NULL,
  [city] nvarchar(100) NULL,
  [state] nvarchar(100) NULL,
  [latitude] decimal(9,6) NULL,
  [longitude] decimal(9,6) NULL,
  [delivery_zone_id] uniqueidentifier NULL,
  [is_default] bit NOT NULL DEFAULT (0),
  CONSTRAINT pk_customer_addresses PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- 8. VENTAS OMNICANAL (POS + catálogo + e-commerce + mesas)
-- [CAT restaurant_tables]
CREATE TABLE dbo.[dining_tables] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NULL,
  [name] nvarchar(100) NOT NULL,
  [capacity] int NULL,
  [qr_token] nvarchar(64) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_dining_tables PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_dining_tables_tenant_id_location_id_name ON dbo.[dining_tables] ([tenant_id], [location_id], [name]) WHERE [location_id] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_dining_tables_qr_token ON dbo.[dining_tables] ([qr_token]) WHERE [qr_token] IS NOT NULL;
GO

-- [CAT order_comment_presets]
CREATE TABLE dbo.[order_note_presets] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [text] nvarchar(200) NOT NULL,
  CONSTRAINT pk_order_note_presets PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_order_note_presets_tenant_id_text ON dbo.[order_note_presets] ([tenant_id], [text]);
GO

-- 8.a INTEGRACIÓN BANCARIA (verificación automática de cobros)
-- [NUEVO] Cuentas receptoras del comercio
CREATE TABLE dbo.[tenant_bank_accounts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [bank_code] char(4) NOT NULL,
  [holder_name] nvarchar(255) NOT NULL,
  [holder_rif] nvarchar(20) NOT NULL,
  [account_last4] char(4) NULL,
  [account_number_ref] nvarchar(255) NULL,
  [pago_movil_phone] nvarchar(20) NULL,
  [currency] nvarchar(10) NOT NULL DEFAULT ('VES'),
  [is_active] bit NOT NULL DEFAULT (1),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_tenant_bank_accounts PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- [NUEVO] Conexión del comercio con la API de su banco (o agregador)
CREATE TABLE dbo.[bank_connections] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [provider_id] uniqueidentifier NOT NULL,
  [bank_account_id] uniqueidentifier NULL,
  [environment] nvarchar(10) NOT NULL DEFAULT ('sandbox'),
  [status] nvarchar(12) NOT NULL DEFAULT ('pending'),
  [enabled_capabilities] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [credentials_secret_ref] nvarchar(255) NOT NULL,
  [webhook_secret_ref] nvarchar(255) NULL,
  [poll_interval_seconds] int NOT NULL DEFAULT (60),
  [last_success_at] datetimeoffset(3) NULL,
  [last_cursor] nvarchar(255) NULL,
  [last_error] nvarchar(max) NULL,
  [consecutive_failures] int NOT NULL DEFAULT (0),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_bank_connections PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_bank_connections_enabled_capabilities_json CHECK (ISJSON([enabled_capabilities]) = 1),
  CONSTRAINT ck_bank_connections_1 CHECK ([environment] IN ('sandbox','production')),
  CONSTRAINT ck_bank_connections_2 CHECK ([status] IN ('pending','active','degraded','error','revoked'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_bank_connections_tenant_id_provider_id_bank_account_id ON dbo.[bank_connections] ([tenant_id], [provider_id], [bank_account_id]) WHERE [bank_account_id] IS NOT NULL;
GO

-- [CAT payment_methods] Métodos configurados por el comercio
CREATE TABLE dbo.[payment_methods] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_id] int NULL,
  [name] nvarchar(100) NOT NULL,
  [method_type] nvarchar(20) NOT NULL,
  [currency] nvarchar(10) NOT NULL,
  [bank_account_id] uniqueidentifier NULL,
  [bank_connection_id] uniqueidentifier NULL,
  [verification_mode] nvarchar(10) NOT NULL DEFAULT ('manual'),
  [igtf_applies] bit NOT NULL DEFAULT (0),
  [requires_reference] bit NOT NULL DEFAULT (0),
  [requires_proof] bit NOT NULL DEFAULT (0),
  [account_details] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [gateway_config_ref] nvarchar(255) NULL,
  [available_pos] bit NOT NULL DEFAULT (1),
  [available_online] bit NOT NULL DEFAULT (1),
  [sort_index] int NOT NULL DEFAULT (0),
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_payment_methods PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_payment_methods_account_details_json CHECK (ISJSON([account_details]) = 1),
  CONSTRAINT ck_payment_methods_1 CHECK ([method_type] IN
                     ('cash','pago_movil','c2p','bank_transfer','debit_card','credit_card',
                      'zelle','crypto','customer_wallet','gift_card','bnpl','gateway','other')),
  CONSTRAINT ck_payment_methods_2 CHECK ([verification_mode] IN ('bank_api','gateway','manual','none')),
  CONSTRAINT ck_pm_bank_api CHECK ([verification_mode] <> 'bank_api' OR [bank_connection_id] IS NOT NULL)
);
GO
GO

-- [NUEVO] Cajas del POS
CREATE TABLE dbo.[registers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [fiscal_printer_serial] nvarchar(50) NULL,
  [device_id] nvarchar(100) NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_registers PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_registers_tenant_id_location_id_name ON dbo.[registers] ([tenant_id], [location_id], [name]);
GO

-- [NUEVO] Turnos de caja (apertura / cierre / arqueo)
CREATE TABLE dbo.[register_sessions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [register_id] uniqueidentifier NOT NULL,
  [opened_by] uniqueidentifier NOT NULL,
  [opened_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [closed_by] uniqueidentifier NULL,
  [closed_at] datetimeoffset(3) NULL,
  [status] nvarchar(10) NOT NULL DEFAULT ('open'),
  [notes] nvarchar(max) NULL,
  CONSTRAINT pk_register_sessions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_register_sessions_1 CHECK ([status] IN ('open','closed'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_register_open ON dbo.[register_sessions] ([register_id]) WHERE [status] = 'open';
GO

-- Arqueo por moneda y método (se cuadra Bs, $ y € por separado)
CREATE TABLE dbo.[register_session_counts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [session_id] uniqueidentifier NOT NULL,
  [payment_method_id] uniqueidentifier NOT NULL,
  [currency] nvarchar(10) NOT NULL,
  [opening_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [expected_amount] decimal(20,4) NULL,
  [counted_amount] decimal(20,4) NULL,
  CONSTRAINT pk_register_session_counts PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_register_session_counts_session_id_payment_method_id ON dbo.[register_session_counts] ([session_id], [payment_method_id]);
GO

CREATE TABLE dbo.[cash_movements] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [session_id] uniqueidentifier NOT NULL,
  [direction] nvarchar(3) NOT NULL,
  [currency] nvarchar(10) NOT NULL,
  [amount] decimal(20,4) NOT NULL,
  [reason] nvarchar(255) NOT NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_cash_movements PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_cash_movements_1 CHECK ([direction] IN ('in','out')),
  CONSTRAINT ck_cash_movements_2 CHECK ([amount] > 0)
);
GO
GO

-- [NUEVO] Carrito persistente (online: abandonados; POS: carritos guardados que
-- se retoman en otra caja o sede, como los "saved carts" de Shopify POS)
CREATE TABLE dbo.[carts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [channel] nvarchar(20) NOT NULL DEFAULT ('online_store'),
  [location_id] uniqueidentifier NULL,
  [name] nvarchar(100) NULL,
  [created_by] uniqueidentifier NULL,
  [customer_id] uniqueidentifier NULL,
  [session_token] nvarchar(100) NOT NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('active'),
  [coupon_code] nvarchar(320) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_carts PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_carts_1 CHECK ([status] IN ('active','converted','abandoned'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_carts_tenant_id_session_token ON dbo.[carts] ([tenant_id], [session_token]);
GO

CREATE TABLE dbo.[cart_items] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [cart_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [modifiers] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [notes] nvarchar(255) NULL,
  CONSTRAINT pk_cart_items PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_cart_items_modifiers_json CHECK (ISJSON([modifiers]) = 1),
  CONSTRAINT ck_cart_items_1 CHECK ([quantity] > 0)
);
GO
GO

-- [CAT orders + FAC orders] Un solo pedido para todos los canales
CREATE TABLE dbo.[orders] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [legacy_identifier] nvarchar(255) NULL,
  [number] bigint NOT NULL DEFAULT (0),
  [channel] nvarchar(20) NOT NULL,
  [location_id] uniqueidentifier NULL,
  [pickup_location_id] uniqueidentifier NULL,
  [register_session_id] uniqueidentifier NULL,
  [origin_device_id] nvarchar(100) NULL,
  [offline_created_at] datetimeoffset(3) NULL,
  [dining_table_id] uniqueidentifier NULL,
  [customer_id] uniqueidentifier NULL,
  [customer_name] nvarchar(255) NULL,
  [customer_document] nvarchar(30) NULL,
  [customer_phone] nvarchar(50) NULL,
  [sales_agent_id] uniqueidentifier NULL,
  [created_by] uniqueidentifier NULL,
  [status] nvarchar(20) NOT NULL DEFAULT ('pending'),
  [payment_status] nvarchar(20) NOT NULL DEFAULT ('unpaid'),
  [fulfillment_status] nvarchar(20) NOT NULL DEFAULT ('unfulfilled'),
  [fulfillment_type] nvarchar(20) NOT NULL DEFAULT ('in_store'),
  [delivery_zone_id] uniqueidentifier NULL,
  [shipping_address] nvarchar(max) NULL,
  [currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [exchange_rate_id] uniqueidentifier NULL,
  [exchange_rate] decimal(20,8) NOT NULL,
  [subtotal] decimal(20,4) NOT NULL DEFAULT (0),
  [discount_total] decimal(20,4) NOT NULL DEFAULT (0),
  [tax_total] decimal(20,4) NOT NULL DEFAULT (0),
  [shipping_total] decimal(20,4) NOT NULL DEFAULT (0),
  [total] decimal(20,4) NOT NULL DEFAULT (0),
  [total_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [coupon_code] nvarchar(320) NULL,
  [quote_valid_until] datetimeoffset(3) NULL,
  [payment_due_at] datetimeoffset(3) NULL,
  [notes] nvarchar(max) NULL,
  [attribution] nvarchar(max) NULL,
  [legacy_data] nvarchar(max) NULL,
  [placed_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [completed_at] datetimeoffset(3) NULL,
  [cancelled_at] datetimeoffset(3) NULL,
  [cancel_reason] nvarchar(255) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [client_ref] nvarchar(100) NULL,
  CONSTRAINT pk_orders PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_orders_shipping_address_json CHECK (ISJSON([shipping_address]) = 1),
  CONSTRAINT ck_orders_attribution_json CHECK (ISJSON([attribution]) = 1),
  CONSTRAINT ck_orders_legacy_data_json CHECK (ISJSON([legacy_data]) = 1),
  CONSTRAINT ck_orders_1 CHECK ([channel] IN
                     ('online_store','pos','whatsapp','table','b2b','marketplace','api')),
  CONSTRAINT ck_orders_2 CHECK ([status] IN
                     ('draft','pending','confirmed','preparing','ready',
                      'out_for_delivery','completed','cancelled')),
  CONSTRAINT ck_orders_3 CHECK ([payment_status] IN
                     ('unpaid','pending_verification','partial','paid','refunded','partially_refunded')),
  CONSTRAINT ck_orders_4 CHECK ([fulfillment_status] IN
                     ('unfulfilled','partial','fulfilled')),
  CONSTRAINT ck_orders_5 CHECK ([fulfillment_type] IN
                     ('in_store','pickup','local_delivery','shipping','dine_in'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_orders_tenant_id_number ON dbo.[orders] ([tenant_id], [number]) WHERE [number] > 0;
CREATE UNIQUE NONCLUSTERED INDEX ux_orders_tenant_id_legacy_identifier ON dbo.[orders] ([tenant_id], [legacy_identifier]) WHERE [legacy_identifier] IS NOT NULL;
CREATE NONCLUSTERED INDEX ix_orders_tenant_time ON dbo.[orders] ([tenant_id], [placed_at] DESC);
CREATE NONCLUSTERED INDEX ix_orders_status ON dbo.[orders] ([tenant_id], [status]) WHERE [status] <> 'completed' AND [status] <> 'cancelled';
CREATE UNIQUE NONCLUSTERED INDEX ux_orders_client_ref ON dbo.[orders] ([tenant_id], [client_ref]) WHERE [client_ref] IS NOT NULL;
GO

-- [FAC order_items + CAT orders.items (JSON) normalizado]
CREATE TABLE dbo.[order_items] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NULL,
  [product_name] nvarchar(255) NOT NULL,
  [variant_name] nvarchar(255) NULL,
  [sku] nvarchar(64) NULL,
  [quantity] decimal(14,3) NOT NULL,
  [unit_price] decimal(20,4) NOT NULL,
  [discount_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [tax_rate_id] uniqueidentifier NULL,
  [tax_rate] decimal(6,3) NOT NULL DEFAULT (16),
  [tax_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [line_total] decimal(20,4) NOT NULL,
  [is_gift_card] bit NOT NULL DEFAULT (0),
  [prep_status] nvarchar(12) NOT NULL DEFAULT ('pending'),
  [notes] nvarchar(255) NULL,
  CONSTRAINT pk_order_items PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_order_items_1 CHECK ([quantity] > 0),
  CONSTRAINT ck_order_items_2 CHECK ([prep_status] IN ('pending','in_progress','done','cancelled'))
);
GO
CREATE NONCLUSTERED INDEX ix_order_items_order ON dbo.[order_items] ([order_id]);
GO

CREATE TABLE dbo.[order_item_modifiers] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_item_id] uniqueidentifier NOT NULL,
  [modifier_option_id] uniqueidentifier NULL,
  [group_name] nvarchar(150) NULL,
  [option_name] nvarchar(150) NOT NULL,
  [price_delta] decimal(20,4) NOT NULL DEFAULT (0),
  [quantity] int NOT NULL DEFAULT (1),
  CONSTRAINT pk_order_item_modifiers PRIMARY KEY CLUSTERED ([id])
);
GO
GO

CREATE TABLE dbo.[order_status_history] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [from_status] nvarchar(20) NULL,
  [to_status] nvarchar(20) NOT NULL,
  [changed_by] uniqueidentifier NULL,
  [note] nvarchar(255) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_order_status_history PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- 8.b FULFILLMENT (modelo Shopify): el pedido se divide en órdenes de
-- despacho, una por sede asignada. Así un pedido online puede salir de un
-- depósito, retirarse en otra tienda o despacharse desde el POS.
-- [NUEVO] Reglas de enrutamiento, se aplican en orden de prioridad
CREATE TABLE dbo.[order_routing_rules] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [priority] int NOT NULL,
  [rule] nvarchar(20) NOT NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  [config] nvarchar(max) NOT NULL DEFAULT ('{}'),
  CONSTRAINT pk_order_routing_rules PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_order_routing_rules_config_json CHECK (ISJSON([config]) = 1),
  CONSTRAINT ck_order_routing_rules_1 CHECK ([rule] IN
              ('minimize_splits','closest_location','location_priority','same_state'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_order_routing_rules_tenant_id_priority ON dbo.[order_routing_rules] ([tenant_id], [priority]);
GO

CREATE TABLE dbo.[fulfillment_orders] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [assigned_location_id] uniqueidentifier NOT NULL,
  [delivery_method] nvarchar(15) NOT NULL,
  [status] nvarchar(20) NOT NULL DEFAULT ('open'),
  [hold_reason] nvarchar(30) NULL,
  [routed_by] nvarchar(10) NOT NULL DEFAULT ('rules'),
  [ready_at] datetimeoffset(3) NULL,
  [fulfilled_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_fulfillment_orders PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_fulfillment_orders_1 CHECK ([delivery_method] IN
                        ('in_store','pickup','local_delivery','shipping','dine_in')),
  CONSTRAINT ck_fulfillment_orders_2 CHECK ([status] IN
                        ('open','in_progress','ready_for_pickup','on_hold','fulfilled','cancelled')),
  CONSTRAINT ck_fulfillment_orders_3 CHECK ([hold_reason] IN
                        ('awaiting_payment','awaiting_transfer','insufficient_stock','payment_expired','manual')),
  CONSTRAINT ck_fulfillment_orders_4 CHECK ([routed_by] IN ('rules','pos','manual'))
);
GO
CREATE NONCLUSTERED INDEX ix_fo_location_open ON dbo.[fulfillment_orders] ([tenant_id], [assigned_location_id], [status]) WHERE [status] <> 'fulfilled' AND [status] <> 'cancelled';
GO

CREATE TABLE dbo.[fulfillment_order_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [fulfillment_order_id] uniqueidentifier NOT NULL,
  [order_item_id] uniqueidentifier NOT NULL,
  [variant_id] uniqueidentifier NULL,
  [quantity] decimal(14,3) NOT NULL,
  [fulfilled_quantity] decimal(14,3) NOT NULL DEFAULT (0),
  CONSTRAINT pk_fulfillment_order_lines PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_fulfillment_order_lines_1 CHECK ([quantity] > 0)
);
GO
GO

-- Despacho real: entrega en mostrador, envío con guía o retiro del cliente
CREATE TABLE dbo.[fulfillments] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [fulfillment_order_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [status] nvarchar(10) NOT NULL DEFAULT ('success'),
  [carrier] nvarchar(50) NULL,
  [tracking_number] nvarchar(100) NULL,
  [tracking_url] nvarchar(500) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_fulfillments PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_fulfillments_1 CHECK ([status] IN ('success','cancelled'))
);
GO
GO

CREATE TABLE dbo.[fulfillment_lines] (
  [tenant_id] uniqueidentifier NOT NULL,
  [fulfillment_id] uniqueidentifier NOT NULL,
  [fulfillment_order_line_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  CONSTRAINT pk_fulfillment_lines PRIMARY KEY CLUSTERED ([fulfillment_id], [fulfillment_order_line_id]),
  CONSTRAINT ck_fulfillment_lines_1 CHECK ([quantity] > 0)
);
GO
GO

-- [NUEVO] Stock comprometido (estado "committed" de Shopify) por línea de despacho.
-- Con expires_at = apartado provisional de un pedido online sin pagar.
CREATE TABLE dbo.[inventory_commitments] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [fulfillment_order_line_id] uniqueidentifier NULL,
  [variant_id] uniqueidentifier NOT NULL,
  [location_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [status] nvarchar(10) NOT NULL DEFAULT ('active'),
  [expires_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_inventory_commitments PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_inventory_commitments_1 CHECK ([quantity] > 0),
  CONSTRAINT ck_inventory_commitments_2 CHECK ([status] IN ('active','fulfilled','released','expired'))
);
GO
CREATE NONCLUSTERED INDEX ix_commitments_expiry ON dbo.[inventory_commitments] ([expires_at]) WHERE [status] = 'active';
CREATE NONCLUSTERED INDEX ix_commitments_order ON dbo.[inventory_commitments] ([order_id]);
GO

-- [NUEVO] Intención de cobro: lo que el sistema ESPERA recibir.
-- Se crea al elegir método en el checkout/POS; el pago real solo nace
-- cuando la API del banco confirma el crédito.
CREATE TABLE dbo.[payment_intents] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [payment_method_id] uniqueidentifier NOT NULL,
  [bank_connection_id] uniqueidentifier NULL,
  [flow] nvarchar(12) NOT NULL,
  [currency] nvarchar(10) NOT NULL,
  [expected_amount] decimal(20,4) NOT NULL,
  [amount_order_currency] decimal(20,4) NOT NULL,
  [exchange_rate] decimal(20,8) NOT NULL,
  [tolerance] decimal(20,4) NOT NULL DEFAULT (0),
  [payer_document] nvarchar(20) NULL,
  [payer_phone] nvarchar(20) NULL,
  [payer_bank_code] char(4) NULL,
  [declared_reference] nvarchar(30) NULL,
  [status] nvarchar(20) NOT NULL DEFAULT ('awaiting_payment'),
  [failure_reason] nvarchar(255) NULL,
  [provider_request_id] nvarchar(100) NULL,
  [idempotency_key] nvarchar(100) NOT NULL DEFAULT (CONVERT(nvarchar(36), NEWID())),
  [verify_attempts] int NOT NULL DEFAULT (0),
  [next_verify_at] datetimeoffset(3) NULL,
  [expires_at] datetimeoffset(3) NOT NULL,
  [succeeded_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_payment_intents PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_payment_intents_1 CHECK ([flow] IN ('p2c','c2p','transfer','card','crypto')),
  CONSTRAINT ck_payment_intents_2 CHECK ([expected_amount] > 0),
  CONSTRAINT ck_payment_intents_3 CHECK ([status] IN
                       ('awaiting_payment','verifying','succeeded','underpaid','failed',
                        'expired','cancelled','needs_review'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_payment_intents_tenant_id_idempotency_key ON dbo.[payment_intents] ([tenant_id], [idempotency_key]);
CREATE NONCLUSTERED INDEX ix_intents_open ON dbo.[payment_intents] ([tenant_id], [status], [next_verify_at]) WHERE [status] IN ('awaiting_payment','verifying');
GO

-- [NUEVO] Créditos que reporta el banco (por webhook, consulta puntual o estado de cuenta).
-- Es la fuente de verdad de que el dinero llegó.
CREATE TABLE dbo.[bank_transactions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [bank_connection_id] uniqueidentifier NOT NULL,
  [bank_account_id] uniqueidentifier NULL,
  [provider_tx_id] nvarchar(100) NOT NULL,
  [source] nvarchar(10) NOT NULL,
  [tx_type] nvarchar(15) NOT NULL,
  [direction] char(1) NOT NULL DEFAULT ('C'),
  [currency] nvarchar(10) NOT NULL DEFAULT ('VES'),
  [amount] decimal(20,2) NOT NULL,
  [reference] nvarchar(30) NULL,
  [payer_document] nvarchar(20) NULL,
  [payer_phone] nvarchar(20) NULL,
  [payer_bank_code] char(4) NULL,
  [description] nvarchar(255) NULL,
  [booked_at] datetimeoffset(3) NOT NULL,
  [received_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [raw] nvarchar(max) NULL,
  [match_status] nvarchar(12) NOT NULL DEFAULT ('unmatched'),
  [matched_payment_id] uniqueidentifier NULL,
  CONSTRAINT pk_bank_transactions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_bank_transactions_raw_json CHECK (ISJSON([raw]) = 1),
  CONSTRAINT ck_bank_transactions_1 CHECK ([source] IN ('webhook','lookup','statement','c2p')),
  CONSTRAINT ck_bank_transactions_2 CHECK ([tx_type] IN
                      ('pago_movil','c2p','transfer','card','deposit','fee','reversal','other')),
  CONSTRAINT ck_bank_transactions_3 CHECK ([direction] IN ('C','D')),
  CONSTRAINT ck_bank_transactions_4 CHECK ([amount] > 0),
  CONSTRAINT ck_bank_transactions_5 CHECK ([match_status] IN
                      ('unmatched','matched','ambiguous','ignored','returned'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_bank_transactions_bank_connection_id_provider_tx_id ON dbo.[bank_transactions] ([bank_connection_id], [provider_tx_id]);
CREATE NONCLUSTERED INDEX ix_bank_tx_ref ON dbo.[bank_transactions] ([tenant_id], [reference]);
CREATE NONCLUSTERED INDEX ix_bank_tx_amount ON dbo.[bank_transactions] ([tenant_id], [amount], [booked_at]);
CREATE NONCLUSTERED INDEX ix_bank_tx_open ON dbo.[bank_transactions] ([tenant_id], [booked_at]) WHERE [match_status] = 'unmatched';
GO

-- [FAC payments] Pago mixto: varias filas por pedido, cada una en su moneda
CREATE TABLE dbo.[payments] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [payment_method_id] uniqueidentifier NOT NULL,
  [payment_intent_id] uniqueidentifier NULL,
  [bank_transaction_id] uniqueidentifier NULL,
  [register_session_id] uniqueidentifier NULL,
  [kind] nvarchar(10) NOT NULL DEFAULT ('payment'),
  [currency] nvarchar(10) NOT NULL,
  [amount] decimal(20,4) NOT NULL,
  [exchange_rate] decimal(20,8) NOT NULL,
  [amount_ves] decimal(20,2) NOT NULL,
  [amount_order_currency] decimal(20,4) NOT NULL,
  [igtf_rate] decimal(6,3) NOT NULL DEFAULT (0),
  [igtf_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [igtf_amount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [change_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [change_currency] nvarchar(10) NULL,
  [change_to_wallet] bit NOT NULL DEFAULT (0),
  [reference] nvarchar(100) NULL,
  [payer_bank_code] nvarchar(4) NULL,
  [payer_phone] nvarchar(20) NULL,
  [payer_document] nvarchar(20) NULL,
  [proof_media_id] uniqueidentifier NULL,
  [status] nvarchar(25) NOT NULL DEFAULT ('confirmed'),
  [verification_source] nvarchar(10) NULL,
  [verified_by] uniqueidentifier NULL,
  [verified_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [return_id] uniqueidentifier NULL,
  CONSTRAINT pk_payments PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_payments_1 CHECK ([kind] IN ('payment','refund')),
  CONSTRAINT ck_payments_2 CHECK ([amount] > 0),
  CONSTRAINT ck_payments_3 CHECK ([status] IN
                        ('pending_verification','confirmed','rejected','refunded')),
  CONSTRAINT ck_payments_4 CHECK ([verification_source] IN ('manual','bank_api','gateway'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_payments_bank_transaction_id ON dbo.[payments] ([bank_transaction_id]) WHERE [bank_transaction_id] IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX ux_payments_reference ON dbo.[payments] ([tenant_id], [payment_method_id], [reference]) WHERE [reference] IS NOT NULL AND [kind] = 'payment' AND [status] <> 'rejected';
CREATE NONCLUSTERED INDEX ix_payments_order ON dbo.[payments] ([order_id]);
GO

-- [NUEVO] Webhooks recibidos de bancos/proveedores (se guardan antes de procesar)
CREATE TABLE dbo.[bank_webhook_events] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [provider_id] uniqueidentifier NOT NULL,
  [bank_connection_id] uniqueidentifier NULL,
  [provider_event_id] nvarchar(150) NOT NULL,
  [signature_valid] bit NOT NULL,
  [payload] nvarchar(max) NOT NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('received'),
  [error] nvarchar(max) NULL,
  [received_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [processed_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_bank_webhook_events PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_bank_webhook_events_payload_json CHECK (ISJSON([payload]) = 1),
  CONSTRAINT ck_bank_webhook_events_1 CHECK ([status] IN ('received','processed','rejected','failed'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_bank_webhook_events_provider_id_provider_event_id ON dbo.[bank_webhook_events] ([provider_id], [provider_event_id]);
GO

-- [NUEVO] Bitácora de llamadas a APIs bancarias (soporte, auditoría, SLA por banco)
CREATE TABLE dbo.[bank_api_calls] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [bank_connection_id] uniqueidentifier NOT NULL,
  [payment_intent_id] uniqueidentifier NULL,
  [operation] nvarchar(30) NOT NULL,
  [http_status] int NULL,
  [outcome] nvarchar(12) NOT NULL,
  [request_redacted] nvarchar(max) NULL,
  [response_redacted] nvarchar(max) NULL,
  [duration_ms] int NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_bank_api_calls PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_bank_api_calls_request_redacted_json CHECK (ISJSON([request_redacted]) = 1),
  CONSTRAINT ck_bank_api_calls_response_redacted_json CHECK (ISJSON([response_redacted]) = 1),
  CONSTRAINT ck_bank_api_calls_1 CHECK ([outcome] IN ('ok','not_found','rejected','error','timeout'))
);
GO
CREATE NONCLUSTERED INDEX ix_bank_calls_conn ON dbo.[bank_api_calls] ([bank_connection_id], [created_at] DESC);
GO

-- [FAC customers.wallet_balance_usd + wallet_transactions] Saldo a favor / crédito
CREATE TABLE dbo.[wallet_transactions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [customer_id] uniqueidentifier NOT NULL,
  [amount] decimal(20,4) NOT NULL,
  [kind] nvarchar(20) NOT NULL,
  [order_id] uniqueidentifier NULL,
  [payment_id] uniqueidentifier NULL,
  [description] nvarchar(255) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_wallet_transactions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_wallet_transactions_1 CHECK ([kind] IN
               ('change','refund','top_up','purchase','adjustment','credit_sale','credit_payment'))
);
GO
GO

-- [NUEVO] Tarjetas de regalo canjeables en tienda online y POS (en moneda de referencia)
CREATE TABLE dbo.[gift_cards] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [code_hash] nvarchar(128) NOT NULL,
  [last_chars] char(4) NOT NULL,
  [currency] nvarchar(10) NOT NULL DEFAULT ('USD'),
  [initial_value] decimal(20,4) NOT NULL,
  [balance] decimal(20,4) NOT NULL,
  [customer_id] uniqueidentifier NULL,
  [issued_order_id] uniqueidentifier NULL,
  [issued_by] uniqueidentifier NULL,
  [expires_on] date NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_gift_cards PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_gift_balance CHECK ([balance] >= 0 AND [balance] <= [initial_value]),
  CONSTRAINT ck_gift_cards_2 CHECK ([initial_value] > 0)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_gift_cards_tenant_id_code_hash ON dbo.[gift_cards] ([tenant_id], [code_hash]);
GO

CREATE TABLE dbo.[gift_card_transactions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [gift_card_id] uniqueidentifier NOT NULL,
  [amount] decimal(20,4) NOT NULL,
  [order_id] uniqueidentifier NULL,
  [payment_id] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_gift_card_transactions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_gift_card_transactions_1 CHECK ([amount] <> 0)
);
GO
GO

-- 9. FACTURACIÓN FISCAL (SENIAT) — opcional por canal
-- [FAC tenants.seniat_digital_printer_api_key -> config segura]
CREATE TABLE dbo.[fiscal_settings] (
  [tenant_id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [pos_mode] nvarchar(20) NOT NULL DEFAULT ('none'),
  [online_mode] nvarchar(20) NOT NULL DEFAULT ('none'),
  [provider_code] nvarchar(50) NULL,
  [provider_environment] nvarchar(10) NOT NULL DEFAULT ('sandbox'),
  [credentials_secret_ref] nvarchar(255) NULL,
  [invoice_footer] nvarchar(max) NULL,
  [is_withholding_agent] bit NOT NULL DEFAULT (0),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_fiscal_settings PRIMARY KEY CLUSTERED ([tenant_id]),
  CONSTRAINT ck_fiscal_settings_1 CHECK ([pos_mode] IN ('none','fiscal_printer','digital','preprinted')),
  CONSTRAINT ck_fiscal_settings_2 CHECK ([online_mode] IN ('none','digital')),
  CONSTRAINT ck_fiscal_settings_3 CHECK ([provider_environment] IN ('sandbox','production'))
);
GO
GO

-- [FAC document_sequences] Numeración por tipo y serie (sin huecos: SELECT ... FOR UPDATE)
CREATE TABLE dbo.[document_sequences] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [document_type] nvarchar(20) NOT NULL,
  [series] nvarchar(10) NOT NULL DEFAULT ('A'),
  [prefix] nvarchar(10) NULL,
  [next_number] bigint NOT NULL DEFAULT (1),
  [padding] smallint NOT NULL DEFAULT (8),
  CONSTRAINT pk_document_sequences PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_document_sequences_1 CHECK ([document_type] IN
                 ('order','invoice','credit_note','debit_note','delivery_note','receipt',
                  'return','transfer','purchase_order'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_document_sequences_tenant_id_document_type_series ON dbo.[document_sequences] ([tenant_id], [document_type], [series]);
GO

-- [FAC fiscal_documents]
CREATE TABLE dbo.[fiscal_documents] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NULL,
  [document_type] nvarchar(20) NOT NULL,
  [issuing_mode] nvarchar(20) NOT NULL,
  [series] nvarchar(10) NOT NULL DEFAULT ('A'),
  [document_number] nvarchar(30) NOT NULL,
  [control_number] nvarchar(40) NULL,
  [related_document_id] uniqueidentifier NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('draft'),
  [emitter_rif] nvarchar(20) NOT NULL,
  [emitter_name] nvarchar(255) NOT NULL,
  [emitter_address] nvarchar(max) NULL,
  [customer_id] uniqueidentifier NULL,
  [customer_doc_type] char(1) NULL,
  [customer_doc_number] nvarchar(20) NULL,
  [customer_name] nvarchar(255) NOT NULL,
  [customer_address] nvarchar(max) NULL,
  [reference_currency] nvarchar(10) NULL,
  [exchange_rate] decimal(20,8) NOT NULL,
  [exchange_rate_date] date NOT NULL,
  [exempt_amount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [tax_base_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [iva_amount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [igtf_base_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [igtf_amount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [total_ves] decimal(20,2) NOT NULL,
  [total_reference] decimal(20,4) NULL,
  [provider_document_id] nvarchar(100) NULL,
  [provider_payload] nvarchar(max) NULL,
  [pdf_media_id] uniqueidentifier NULL,
  [issued_at] datetimeoffset(3) NULL,
  [voided_at] datetimeoffset(3) NULL,
  [void_reason] nvarchar(255) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_fiscal_documents PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_fiscal_documents_provider_payload_json CHECK (ISJSON([provider_payload]) = 1),
  CONSTRAINT ck_fiscal_documents_1 CHECK ([document_type] IN
                        ('invoice','credit_note','debit_note','delivery_note')),
  CONSTRAINT ck_fiscal_documents_2 CHECK ([issuing_mode] IN
                        ('digital','fiscal_printer','preprinted')),
  CONSTRAINT ck_fiscal_documents_3 CHECK ([status] IN
                        ('draft','pending','issued','failed','voided'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_fiscal_documents_tenant_id_document_type_series_document_number ON dbo.[fiscal_documents] ([tenant_id], [document_type], [series], [document_number]);
CREATE NONCLUSTERED INDEX ix_fiscal_docs_period ON dbo.[fiscal_documents] ([tenant_id], [issued_at]);
GO

-- [FAC fiscal_document_items]
CREATE TABLE dbo.[fiscal_document_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [fiscal_document_id] uniqueidentifier NOT NULL,
  [order_item_id] uniqueidentifier NULL,
  [variant_id] uniqueidentifier NULL,
  [sku] nvarchar(64) NULL,
  [description] nvarchar(255) NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [unit_price_ves] decimal(20,2) NOT NULL,
  [discount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [tax_code] nvarchar(10) NOT NULL,
  [tax_rate] decimal(6,3) NOT NULL,
  [tax_amount_ves] decimal(20,2) NOT NULL DEFAULT (0),
  [line_total_ves] decimal(20,2) NOT NULL,
  CONSTRAINT pk_fiscal_document_lines PRIMARY KEY CLUSTERED ([id])
);
GO
GO

-- [NUEVO] Resumen por alícuota (exigido en la representación de la factura)
CREATE TABLE dbo.[fiscal_document_taxes] (
  [tenant_id] uniqueidentifier NOT NULL,
  [fiscal_document_id] uniqueidentifier NOT NULL,
  [tax_code] nvarchar(10) NOT NULL,
  [tax_rate] decimal(6,3) NOT NULL,
  [base_ves] decimal(20,2) NOT NULL,
  [amount_ves] decimal(20,2) NOT NULL,
  CONSTRAINT pk_fiscal_document_taxes PRIMARY KEY CLUSTERED ([fiscal_document_id], [tax_code])
);
GO
GO

-- [NUEVO] Bitácora de llamadas a la imprenta digital (soporte y auditoría)
CREATE TABLE dbo.[fiscal_provider_logs] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [fiscal_document_id] uniqueidentifier NULL,
  [operation] nvarchar(30) NOT NULL,
  [http_status] int NULL,
  [request_body] nvarchar(max) NULL,
  [response_body] nvarchar(max) NULL,
  [duration_ms] int NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_fiscal_provider_logs PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_fiscal_provider_logs_request_body_json CHECK (ISJSON([request_body]) = 1),
  CONSTRAINT ck_fiscal_provider_logs_response_body_json CHECK (ISJSON([response_body]) = 1)
);
GO
GO

-- [FAC sales_commissions] (ahora ligada al pedido; la factura es opcional)
CREATE TABLE dbo.[sales_commissions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [sales_agent_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [fiscal_document_id] uniqueidentifier NULL,
  [base_amount] decimal(20,4) NOT NULL,
  [rate] decimal(6,3) NOT NULL,
  [amount] decimal(20,4) NOT NULL,
  [status] nvarchar(10) NOT NULL DEFAULT ('pending'),
  [paid_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_sales_commissions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_sales_commissions_1 CHECK ([status] IN ('pending','approved','paid','void'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_sales_commissions_sales_agent_id_order_id ON dbo.[sales_commissions] ([sales_agent_id], [order_id]);
GO

-- [NUEVO] Comprobantes de retención RECIBIDOS de clientes Contribuyentes Especiales
-- (IVA/ISLR). Lo retenido cuenta como cobrado en la cuenta por cobrar del cliente.
CREATE TABLE dbo.[withholding_receipts] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [customer_id] uniqueidentifier NOT NULL,
  [fiscal_document_id] uniqueidentifier NOT NULL,
  [tax] nvarchar(4) NOT NULL,
  [receipt_number] nvarchar(30) NOT NULL,
  [receipt_date] date NOT NULL,
  [fiscal_period] char(7) NOT NULL,
  [base_ves] decimal(20,2) NOT NULL,
  [rate] decimal(6,3) NOT NULL,
  [amount_ves] decimal(20,2) NOT NULL,
  [file_media_id] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_withholding_receipts PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_withholding_receipts_1 CHECK ([tax] IN ('IVA','ISLR'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_withholding_receipts_tenant_id_customer_id_tax_receipt_number ON dbo.[withholding_receipts] ([tenant_id], [customer_id], [tax], [receipt_number]);
GO

-- 9.b DEVOLUCIONES Y CAMBIOS ENTRE CANALES (compra online, devuelve en tienda)
CREATE TABLE dbo.[returns] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [order_id] uniqueidentifier NOT NULL,
  [number] nvarchar(30) NOT NULL,
  [channel] nvarchar(20) NOT NULL,
  [received_at_location_id] uniqueidentifier NULL,
  [status] nvarchar(12) NOT NULL DEFAULT ('open'),
  [refund_method] nvarchar(15) NOT NULL,
  [refund_amount] decimal(20,4) NOT NULL DEFAULT (0),
  [exchange_order_id] uniqueidentifier NULL,
  [credit_note_id] uniqueidentifier NULL,
  [reason_note] nvarchar(255) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [closed_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_returns PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_returns_1 CHECK ([channel] IN ('pos','online_store','backoffice')),
  CONSTRAINT ck_returns_2 CHECK ([status] IN ('requested','open','closed','declined','cancelled')),
  CONSTRAINT ck_returns_3 CHECK ([refund_method] IN
                      ('original','store_credit','gift_card','cash','exchange','none'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_returns_tenant_id_number ON dbo.[returns] ([tenant_id], [number]);
GO

CREATE TABLE dbo.[return_lines] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [return_id] uniqueidentifier NOT NULL,
  [order_item_id] uniqueidentifier NOT NULL,
  [quantity] decimal(14,3) NOT NULL,
  [reason] nvarchar(20) NOT NULL DEFAULT ('other'),
  [condition] nvarchar(15) NOT NULL DEFAULT ('resellable'),
  [restock] bit NOT NULL DEFAULT (1),
  [restock_location_id] uniqueidentifier NULL,
  CONSTRAINT pk_return_lines PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_return_lines_1 CHECK ([quantity] > 0),
  CONSTRAINT ck_return_lines_2 CHECK ([reason] IN
                       ('size','defective','not_as_described','changed_mind','wrong_item','other')),
  CONSTRAINT ck_return_lines_3 CHECK ([condition] IN ('resellable','damaged','quality_control'))
);
GO
GO

-- 10. TIENDA ONLINE: identidad visual, page builder y SEO
-- [CAT users: logo, banner, slogan, header, heading_*, redes, whatsapp_button,
-- portfolio_mode, image_aspect_ratio, logo_rounded]
CREATE TABLE dbo.[storefront_settings] (
  [tenant_id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [mode] nvarchar(12) NOT NULL DEFAULT ('catalog'),
  [logo_media_id] uniqueidentifier NULL,
  [banner_media_id] uniqueidentifier NULL,
  [favicon_media_id] uniqueidentifier NULL,
  [heading_background_media_id] uniqueidentifier NULL,
  [heading_background_color] nvarchar(50) NULL,
  [slogan] nvarchar(255) NULL,
  [header_text] nvarchar(255) NULL,
  [heading_content] nvarchar(max) NULL,
  [logo_rounded] bit NOT NULL DEFAULT (0),
  [image_aspect_ratio] nvarchar(10) NULL,
  [whatsapp_number] nvarchar(20) NULL,
  [whatsapp_button] bit NOT NULL DEFAULT (1),
  [social_links] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [default_seo_title] nvarchar(70) NULL,
  [default_seo_description] nvarchar(170) NULL,
  [og_image_media_id] uniqueidentifier NULL,
  [analytics] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [robots_txt] nvarchar(max) NULL,
  [is_published] bit NOT NULL DEFAULT (1),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_storefront_settings PRIMARY KEY CLUSTERED ([tenant_id]),
  CONSTRAINT ck_storefront_settings_social_links_json CHECK (ISJSON([social_links]) = 1),
  CONSTRAINT ck_storefront_settings_analytics_json CHECK (ISJSON([analytics]) = 1),
  CONSTRAINT ck_storefront_settings_1 CHECK ([mode] IN ('portfolio','catalog','ecommerce'))
);
GO
GO

-- [FAC themes + CAT theme_color/background_color/layout_model]
CREATE TABLE dbo.[themes] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [base_template] nvarchar(50) NOT NULL DEFAULT ('default'),
  [global_styles] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [layout_data] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [is_active] bit NOT NULL DEFAULT (0),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_themes PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_themes_global_styles_json CHECK (ISJSON([global_styles]) = 1),
  CONSTRAINT ck_themes_layout_data_json CHECK (ISJSON([layout_data]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_themes_active ON dbo.[themes] ([tenant_id]) WHERE [is_active] = 1;
GO

-- [FAC data_sources]
CREATE TABLE dbo.[data_sources] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [reference_key] nvarchar(100) NOT NULL,
  [source_type] nvarchar(20) NOT NULL,
  [configuration] nvarchar(max) NOT NULL DEFAULT ('{}'),
  CONSTRAINT pk_data_sources PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_data_sources_configuration_json CHECK (ISJSON([configuration]) = 1),
  CONSTRAINT ck_data_sources_1 CHECK ([source_type] IN
                 ('products','categories','promotions','collection','static','reviews'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_data_sources_tenant_id_reference_key ON dbo.[data_sources] ([tenant_id], [reference_key]);
GO

-- [FAC builder_components] tenant_id NULL = componente de la librería global
CREATE TABLE dbo.[builder_components] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [component_type] nvarchar(50) NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [props_schema] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [default_props] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [data_source_id] uniqueidentifier NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  CONSTRAINT pk_builder_components PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_builder_components_props_schema_json CHECK (ISJSON([props_schema]) = 1),
  CONSTRAINT ck_builder_components_default_props_json CHECK (ISJSON([default_props]) = 1)
);
GO
GO

-- [FAC pages] + SEO + publicación por versiones
CREATE TABLE dbo.[pages] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [theme_id] uniqueidentifier NULL,
  [page_type] nvarchar(20) NOT NULL DEFAULT ('custom'),
  [title] nvarchar(255) NOT NULL,
  [route_path] nvarchar(255) NOT NULL,
  [status] nvarchar(10) NOT NULL DEFAULT ('draft'),
  [draft_data] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [published_version_id] uniqueidentifier NULL,
  [seo_title] nvarchar(70) NULL,
  [seo_description] nvarchar(170) NULL,
  [canonical_url] nvarchar(500) NULL,
  [og_image_media_id] uniqueidentifier NULL,
  [noindex] bit NOT NULL DEFAULT (0),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_pages PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_pages_draft_data_json CHECK (ISJSON([draft_data]) = 1),
  CONSTRAINT ck_pages_1 CHECK ([page_type] IN
                        ('home','custom','landing','product_template','category_template','legal','blog')),
  CONSTRAINT ck_pages_2 CHECK ([status] IN ('draft','published','archived'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_pages_tenant_id_route_path ON dbo.[pages] ([tenant_id], [route_path]);
GO

CREATE TABLE dbo.[page_versions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [page_id] uniqueidentifier NOT NULL,
  [version] int NOT NULL,
  [components_data] nvarchar(max) NOT NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_page_versions PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_page_versions_components_data_json CHECK (ISJSON([components_data]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_page_versions_page_id_version ON dbo.[page_versions] ([page_id], [version]);
GO

CREATE TABLE dbo.[navigation_menus] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [handle] nvarchar(50) NOT NULL,
  [items] nvarchar(max) NOT NULL DEFAULT ('[]'),
  CONSTRAINT pk_navigation_menus PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_navigation_menus_items_json CHECK (ISJSON([items]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_navigation_menus_tenant_id_handle ON dbo.[navigation_menus] ([tenant_id], [handle]);
GO

-- [NUEVO] Redirecciones 301 (cambios de slug, migración desde el catálogo viejo)
CREATE TABLE dbo.[url_redirects] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [from_path] nvarchar(500) NOT NULL,
  [to_path] nvarchar(500) NOT NULL,
  [status_code] smallint NOT NULL DEFAULT (301),
  [hits] int NOT NULL DEFAULT (0),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_url_redirects PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_url_redirects_1 CHECK ([status_code] IN (301,302,410))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_url_redirects_tenant_id_from_path ON dbo.[url_redirects] ([tenant_id], [from_path]);
GO

-- 10.b API PÚBLICA, WEBHOOKS Y EVENTOS (ERP, contabilidad, apps)
-- Llaves de API por comercio con alcances (Shopify: custom apps / access scopes)
CREATE TABLE dbo.[api_clients] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [name] nvarchar(100) NOT NULL,
  [key_prefix] char(8) NOT NULL,
  [key_hash] nvarchar(255) NOT NULL,
  [scopes] nvarchar(max) NOT NULL DEFAULT ('[]'),
  [last_used_at] datetimeoffset(3) NULL,
  [revoked_at] datetimeoffset(3) NULL,
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_api_clients PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_api_clients_scopes_json CHECK (ISJSON([scopes]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_api_clients_key_prefix ON dbo.[api_clients] ([key_prefix]);
GO

-- Outbox transaccional: el evento se escribe en la misma transacción que el
-- cambio, y un worker lo publica (webhooks, colas, sincronización con POS).
CREATE TABLE dbo.[event_outbox] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [topic] nvarchar(50) NOT NULL,
  [entity_id] uniqueidentifier NOT NULL,
  [payload] nvarchar(max) NOT NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [published_at] datetimeoffset(3) NULL,
  CONSTRAINT pk_event_outbox PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_event_outbox_payload_json CHECK (ISJSON([payload]) = 1)
);
GO
CREATE NONCLUSTERED INDEX ix_outbox_pending ON dbo.[event_outbox] ([id]) WHERE [published_at] IS NULL;
GO

CREATE TABLE dbo.[webhook_subscriptions] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [api_client_id] uniqueidentifier NULL,
  [topic] nvarchar(50) NOT NULL,
  [endpoint_url] nvarchar(500) NOT NULL,
  [secret_ref] nvarchar(255) NOT NULL,
  [is_active] bit NOT NULL DEFAULT (1),
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_webhook_subscriptions PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_webhook_subscriptions_tenant_id_topic_endpoint_url ON dbo.[webhook_subscriptions] ([tenant_id], [topic], [endpoint_url]);
GO

CREATE TABLE dbo.[webhook_deliveries] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [subscription_id] uniqueidentifier NOT NULL,
  [event_id] bigint NOT NULL,
  [attempt] int NOT NULL DEFAULT (1),
  [status] nvarchar(10) NOT NULL,
  [response_code] int NULL,
  [next_retry_at] datetimeoffset(3) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_webhook_deliveries PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_webhook_deliveries_1 CHECK ([status] IN ('success','failed','pending'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_webhook_deliveries_subscription_id_event_id_attempt ON dbo.[webhook_deliveries] ([subscription_id], [event_id], [attempt]);
GO

-- 11. ANALÍTICA Y REPORTES
-- [CAT page_views] Particionar por mes en producción (o enviar a ClickHouse)
CREATE TABLE dbo.[page_views] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NULL,
  [app] nvarchar(20) NOT NULL,
  [path] nvarchar(500) NOT NULL,
  [session_id] nvarchar(64) NULL,
  [referrer] nvarchar(500) NULL,
  [referrer_host] nvarchar(255) NULL,
  [utm_source] nvarchar(255) NULL,
  [utm_medium] nvarchar(255) NULL,
  [utm_campaign] nvarchar(255) NULL,
  [utm_term] nvarchar(255) NULL,
  [utm_content] nvarchar(255) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_page_views PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE NONCLUSTERED INDEX ix_page_views_tenant ON dbo.[page_views] ([tenant_id], [created_at]);
GO

-- [CAT product_views]
CREATE TABLE dbo.[product_views] (
  [id] bigint IDENTITY(1,1) NOT NULL,
  [tenant_id] uniqueidentifier NOT NULL,
  [product_id] uniqueidentifier NOT NULL,
  [session_id] nvarchar(64) NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_product_views PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE NONCLUSTERED INDEX ix_product_views ON dbo.[product_views] ([tenant_id], [product_id], [created_at]);
GO

-- [CAT reports] tenant_id NULL = reporte global de la plataforma
CREATE TABLE dbo.[reports] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NULL,
  [legacy_id] int NULL,
  [title] nvarchar(100) NOT NULL,
  [description] nvarchar(500) NULL,
  [content] nvarchar(max) NULL,
  [configuration] nvarchar(max) NULL,
  [visible_to_tenants] bit NOT NULL DEFAULT (0),
  [created_by] uniqueidentifier NULL,
  [last_executed_at] datetimeoffset(3) NULL,
  [last_executed_by] uniqueidentifier NULL,
  CONSTRAINT pk_reports PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_reports_configuration_json CHECK (ISJSON([configuration]) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_reports_legacy_id ON dbo.[reports] ([legacy_id]) WHERE [legacy_id] IS NOT NULL;
GO

-- [CAT reports_queries]
CREATE TABLE dbo.[report_queries] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [report_id] uniqueidentifier NOT NULL,
  [identifier] nvarchar(100) NOT NULL,
  [name] nvarchar(255) NULL,
  [content] nvarchar(max) NULL,
  [sort_index] int NULL,
  CONSTRAINT pk_report_queries PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_report_queries_report_id_identifier ON dbo.[report_queries] ([report_id], [identifier]);
GO

-- [CAT reports_variables]
CREATE TABLE dbo.[report_variables] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [report_id] uniqueidentifier NOT NULL,
  [identifier] nvarchar(100) NOT NULL,
  [name] nvarchar(255) NULL,
  [var_type] nvarchar(50) NULL,
  [query] nvarchar(max) NULL,
  [multiple] bit NOT NULL DEFAULT (0),
  [return_field] nvarchar(50) NULL,
  [show_field] nvarchar(50) NULL,
  [depends_on] nvarchar(100) NULL,
  CONSTRAINT pk_report_variables PRIMARY KEY CLUSTERED ([id])
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_report_variables_report_id_identifier ON dbo.[report_variables] ([report_id], [identifier]);
GO

-- [CAT users_reports + sub_users_reports] -> un solo control de acceso
CREATE TABLE dbo.[report_access] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [report_id] uniqueidentifier NOT NULL,
  [tenant_id] uniqueidentifier NULL,
  [user_id] uniqueidentifier NULL,
  [role_id] uniqueidentifier NULL,
  CONSTRAINT pk_report_access PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_report_access CHECK ((CASE WHEN [user_id] IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN [role_id] IS NOT NULL THEN 1 ELSE 0 END) = 1)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_report_access_report_id_tenant_id_user_id_role_id ON dbo.[report_access] ([report_id], [tenant_id], [user_id], [role_id]);
GO

-- [EXT custom_blocks] Bloques del page builder definidos por el comerciante
CREATE TABLE dbo.[custom_blocks] (
  [id] uniqueidentifier NOT NULL DEFAULT (NEWSEQUENTIALID()),
  [tenant_id] uniqueidentifier NOT NULL,
  [block_key] nvarchar(60) NOT NULL,
  [kind] nvarchar(10) NOT NULL DEFAULT ('custom'),
  [label] nvarchar(120) NOT NULL,
  [description] nvarchar(300) NULL,
  [category] nvarchar(40) NULL,
  [definition] nvarchar(max) NOT NULL DEFAULT ('{}'),
  [is_active] bit NOT NULL DEFAULT (1),
  [created_by] uniqueidentifier NULL,
  [created_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  [updated_at] datetimeoffset(3) NOT NULL DEFAULT (SYSDATETIMEOFFSET()),
  CONSTRAINT pk_custom_blocks PRIMARY KEY CLUSTERED ([id]),
  CONSTRAINT ck_custom_blocks_definition_json CHECK (ISJSON([definition]) = 1),
  CONSTRAINT ck_custom_blocks_1 CHECK ([kind] IN ('custom','override'))
);
GO
CREATE UNIQUE NONCLUSTERED INDEX ux_custom_blocks_tenant_id_block_key ON dbo.[custom_blocks] ([tenant_id], [block_key]);
GO

-- =====================================================================
--  LLAVES FORÁNEAS (al final para evitar el orden de creación)
--  Hacia tenants: NO ACTION (los comercios se dan de baja con status='cancelled').
-- =====================================================================
ALTER TABLE dbo.[payment_providers] ADD CONSTRAINT fk_payment_providers_bank_code FOREIGN KEY ([bank_code]) REFERENCES dbo.[banks] ([code]);
ALTER TABLE dbo.[plan_prices] ADD CONSTRAINT fk_plan_prices_plan_id FOREIGN KEY ([plan_id]) REFERENCES dbo.[plans] ([id]);
ALTER TABLE dbo.[tenant_domains] ADD CONSTRAINT fk_tenant_domains_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[subscriptions] ADD CONSTRAINT fk_subscriptions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[subscriptions] ADD CONSTRAINT fk_subscriptions_plan_price_id FOREIGN KEY ([plan_price_id]) REFERENCES dbo.[plan_prices] ([id]);
ALTER TABLE dbo.[auth_tokens] ADD CONSTRAINT fk_auth_tokens_user_id FOREIGN KEY ([user_id]) REFERENCES dbo.[users] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[roles] ADD CONSTRAINT fk_roles_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[tenant_members] ADD CONSTRAINT fk_tenant_members_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[tenant_members] ADD CONSTRAINT fk_tenant_members_user_id FOREIGN KEY ([user_id]) REFERENCES dbo.[users] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[tenant_members] ADD CONSTRAINT fk_tenant_members_role_id FOREIGN KEY ([role_id]) REFERENCES dbo.[roles] ([id]);
ALTER TABLE dbo.[audit_logs] ADD CONSTRAINT fk_audit_logs_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[audit_logs] ADD CONSTRAINT fk_audit_logs_user_id FOREIGN KEY ([user_id]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[tenant_settings] ADD CONSTRAINT fk_tenant_settings_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[tenant_settings] ADD CONSTRAINT fk_tenant_settings_pricing_currency FOREIGN KEY ([pricing_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[tenant_settings] ADD CONSTRAINT fk_tenant_settings_settlement_currency FOREIGN KEY ([settlement_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[tenant_settings] ADD CONSTRAINT fk_settings_location FOREIGN KEY ([default_location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[exchange_rates] ADD CONSTRAINT fk_exchange_rates_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[exchange_rates] ADD CONSTRAINT fk_exchange_rates_base_currency FOREIGN KEY ([base_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[exchange_rates] ADD CONSTRAINT fk_exchange_rates_quote_currency FOREIGN KEY ([quote_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[exchange_rates] ADD CONSTRAINT fk_exchange_rates_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[tax_rates] ADD CONSTRAINT fk_tax_rates_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[media] ADD CONSTRAINT fk_media_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_subscription_id FOREIGN KEY ([subscription_id]) REFERENCES dbo.[subscriptions] ([id]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_plan_price_id FOREIGN KEY ([plan_price_id]) REFERENCES dbo.[plan_prices] ([id]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_currency_paid FOREIGN KEY ([currency_paid]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_proof_media_id FOREIGN KEY ([proof_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[subscription_payments] ADD CONSTRAINT fk_subscription_payments_reviewed_by FOREIGN KEY ([reviewed_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[subscription_reminders] ADD CONSTRAINT fk_subscription_reminders_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[locations] ADD CONSTRAINT fk_locations_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[sales_channels] ADD CONSTRAINT fk_sales_channels_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[member_locations] ADD CONSTRAINT fk_member_locations_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[member_locations] ADD CONSTRAINT fk_member_locations_member_id FOREIGN KEY ([member_id]) REFERENCES dbo.[tenant_members] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[member_locations] ADD CONSTRAINT fk_member_locations_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[member_locations] ADD CONSTRAINT fk_member_locations_role_id FOREIGN KEY ([role_id]) REFERENCES dbo.[roles] ([id]);
ALTER TABLE dbo.[brands] ADD CONSTRAINT fk_brands_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[brands] ADD CONSTRAINT fk_brands_logo_id FOREIGN KEY ([logo_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[categories] ADD CONSTRAINT fk_categories_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[categories] ADD CONSTRAINT fk_categories_parent_id FOREIGN KEY ([parent_id]) REFERENCES dbo.[categories] ([id]);
ALTER TABLE dbo.[categories] ADD CONSTRAINT fk_categories_image_id FOREIGN KEY ([image_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[products] ADD CONSTRAINT fk_products_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[products] ADD CONSTRAINT fk_products_brand_id FOREIGN KEY ([brand_id]) REFERENCES dbo.[brands] ([id]);
ALTER TABLE dbo.[products] ADD CONSTRAINT fk_products_primary_category_id FOREIGN KEY ([primary_category_id]) REFERENCES dbo.[categories] ([id]);
ALTER TABLE dbo.[products] ADD CONSTRAINT fk_products_tax_rate_id FOREIGN KEY ([tax_rate_id]) REFERENCES dbo.[tax_rates] ([id]);
ALTER TABLE dbo.[product_publications] ADD CONSTRAINT fk_product_publications_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_publications] ADD CONSTRAINT fk_product_publications_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_publications] ADD CONSTRAINT fk_product_publications_channel_id FOREIGN KEY ([channel_id]) REFERENCES dbo.[sales_channels] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_variants] ADD CONSTRAINT fk_product_variants_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_variants] ADD CONSTRAINT fk_product_variants_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_categories] ADD CONSTRAINT fk_product_categories_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_categories] ADD CONSTRAINT fk_product_categories_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_categories] ADD CONSTRAINT fk_product_categories_category_id FOREIGN KEY ([category_id]) REFERENCES dbo.[categories] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_media] ADD CONSTRAINT fk_product_media_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_media] ADD CONSTRAINT fk_product_media_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_media] ADD CONSTRAINT fk_product_media_media_id FOREIGN KEY ([media_id]) REFERENCES dbo.[media] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_media] ADD CONSTRAINT fk_product_media_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[modifier_groups] ADD CONSTRAINT fk_modifier_groups_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[modifier_options] ADD CONSTRAINT fk_modifier_options_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[modifier_options] ADD CONSTRAINT fk_modifier_options_group_id FOREIGN KEY ([group_id]) REFERENCES dbo.[modifier_groups] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[modifier_options] ADD CONSTRAINT fk_modifier_options_linked_variant_id FOREIGN KEY ([linked_variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[product_modifier_groups] ADD CONSTRAINT fk_product_modifier_groups_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_modifier_groups] ADD CONSTRAINT fk_product_modifier_groups_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[product_modifier_groups] ADD CONSTRAINT fk_product_modifier_groups_group_id FOREIGN KEY ([group_id]) REFERENCES dbo.[modifier_groups] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[price_lists] ADD CONSTRAINT fk_price_lists_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[price_lists] ADD CONSTRAINT fk_price_lists_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[price_list_items] ADD CONSTRAINT fk_price_list_items_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[price_list_items] ADD CONSTRAINT fk_price_list_items_price_list_id FOREIGN KEY ([price_list_id]) REFERENCES dbo.[price_lists] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[price_list_items] ADD CONSTRAINT fk_price_list_items_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[promotions] ADD CONSTRAINT fk_promotions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[promotion_targets] ADD CONSTRAINT fk_promotion_targets_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[promotion_targets] ADD CONSTRAINT fk_promotion_targets_promotion_id FOREIGN KEY ([promotion_id]) REFERENCES dbo.[promotions] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[promotion_targets] ADD CONSTRAINT fk_promotion_targets_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[promotion_targets] ADD CONSTRAINT fk_promotion_targets_category_id FOREIGN KEY ([category_id]) REFERENCES dbo.[categories] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_levels] ADD CONSTRAINT fk_inventory_levels_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_levels] ADD CONSTRAINT fk_inventory_levels_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_levels] ADD CONSTRAINT fk_inventory_levels_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_lots] ADD CONSTRAINT fk_inventory_lots_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_lots] ADD CONSTRAINT fk_inventory_lots_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_lots] ADD CONSTRAINT fk_inventory_lots_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[suppliers] ADD CONSTRAINT fk_suppliers_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[purchase_orders] ADD CONSTRAINT fk_purchase_orders_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[purchase_orders] ADD CONSTRAINT fk_purchase_orders_supplier_id FOREIGN KEY ([supplier_id]) REFERENCES dbo.[suppliers] ([id]);
ALTER TABLE dbo.[purchase_orders] ADD CONSTRAINT fk_purchase_orders_destination_id FOREIGN KEY ([destination_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[purchase_orders] ADD CONSTRAINT fk_purchase_orders_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[purchase_orders] ADD CONSTRAINT fk_purchase_orders_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[purchase_order_lines] ADD CONSTRAINT fk_purchase_order_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[purchase_order_lines] ADD CONSTRAINT fk_purchase_order_lines_purchase_order_id FOREIGN KEY ([purchase_order_id]) REFERENCES dbo.[purchase_orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[purchase_order_lines] ADD CONSTRAINT fk_purchase_order_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_purchase_order_id FOREIGN KEY ([purchase_order_id]) REFERENCES dbo.[purchase_orders] ([id]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_supplier_id FOREIGN KEY ([supplier_id]) REFERENCES dbo.[suppliers] ([id]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[purchase_receipts] ADD CONSTRAINT fk_purchase_receipts_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[purchase_receipt_lines] ADD CONSTRAINT fk_purchase_receipt_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[purchase_receipt_lines] ADD CONSTRAINT fk_purchase_receipt_lines_receipt_id FOREIGN KEY ([receipt_id]) REFERENCES dbo.[purchase_receipts] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[purchase_receipt_lines] ADD CONSTRAINT fk_purchase_receipt_lines_po_line_id FOREIGN KEY ([po_line_id]) REFERENCES dbo.[purchase_order_lines] ([id]);
ALTER TABLE dbo.[purchase_receipt_lines] ADD CONSTRAINT fk_purchase_receipt_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[inventory_movements] ADD CONSTRAINT fk_inventory_movements_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_movements] ADD CONSTRAINT fk_inventory_movements_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[inventory_movements] ADD CONSTRAINT fk_inventory_movements_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[inventory_movements] ADD CONSTRAINT fk_inventory_movements_lot_id FOREIGN KEY ([lot_id]) REFERENCES dbo.[inventory_lots] ([id]);
ALTER TABLE dbo.[inventory_movements] ADD CONSTRAINT fk_inventory_movements_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[stock_transfers] ADD CONSTRAINT fk_stock_transfers_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[stock_transfers] ADD CONSTRAINT fk_stock_transfers_origin_id FOREIGN KEY ([origin_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[stock_transfers] ADD CONSTRAINT fk_stock_transfers_destination_id FOREIGN KEY ([destination_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[stock_transfers] ADD CONSTRAINT fk_stock_transfers_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[stock_transfers] ADD CONSTRAINT fk_transfer_order FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[stock_transfer_lines] ADD CONSTRAINT fk_stock_transfer_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[stock_transfer_lines] ADD CONSTRAINT fk_stock_transfer_lines_transfer_id FOREIGN KEY ([transfer_id]) REFERENCES dbo.[stock_transfers] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[stock_transfer_lines] ADD CONSTRAINT fk_stock_transfer_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[inventory_counts] ADD CONSTRAINT fk_inventory_counts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_counts] ADD CONSTRAINT fk_inventory_counts_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[inventory_counts] ADD CONSTRAINT fk_inventory_counts_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[inventory_count_lines] ADD CONSTRAINT fk_inventory_count_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_count_lines] ADD CONSTRAINT fk_inventory_count_lines_count_id FOREIGN KEY ([count_id]) REFERENCES dbo.[inventory_counts] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_count_lines] ADD CONSTRAINT fk_inventory_count_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[sales_zones] ADD CONSTRAINT fk_sales_zones_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[sales_agents] ADD CONSTRAINT fk_sales_agents_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[sales_agents] ADD CONSTRAINT fk_sales_agents_member_id FOREIGN KEY ([member_id]) REFERENCES dbo.[tenant_members] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[sales_agents] ADD CONSTRAINT fk_sales_agents_zone_id FOREIGN KEY ([zone_id]) REFERENCES dbo.[sales_zones] ([id]);
ALTER TABLE dbo.[delivery_zones] ADD CONSTRAINT fk_delivery_zones_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[delivery_zones] ADD CONSTRAINT fk_delivery_zones_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[customers] ADD CONSTRAINT fk_customers_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[customers] ADD CONSTRAINT fk_customers_default_sales_agent_id FOREIGN KEY ([default_sales_agent_id]) REFERENCES dbo.[sales_agents] ([id]);
ALTER TABLE dbo.[customers] ADD CONSTRAINT fk_customers_price_list_id FOREIGN KEY ([price_list_id]) REFERENCES dbo.[price_lists] ([id]);
ALTER TABLE dbo.[customer_addresses] ADD CONSTRAINT fk_customer_addresses_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[customer_addresses] ADD CONSTRAINT fk_customer_addresses_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[customer_addresses] ADD CONSTRAINT fk_customer_addresses_delivery_zone_id FOREIGN KEY ([delivery_zone_id]) REFERENCES dbo.[delivery_zones] ([id]);
ALTER TABLE dbo.[dining_tables] ADD CONSTRAINT fk_dining_tables_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[dining_tables] ADD CONSTRAINT fk_dining_tables_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[order_note_presets] ADD CONSTRAINT fk_order_note_presets_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[tenant_bank_accounts] ADD CONSTRAINT fk_tenant_bank_accounts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[tenant_bank_accounts] ADD CONSTRAINT fk_tenant_bank_accounts_bank_code FOREIGN KEY ([bank_code]) REFERENCES dbo.[banks] ([code]);
ALTER TABLE dbo.[tenant_bank_accounts] ADD CONSTRAINT fk_tenant_bank_accounts_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[bank_connections] ADD CONSTRAINT fk_bank_connections_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[bank_connections] ADD CONSTRAINT fk_bank_connections_provider_id FOREIGN KEY ([provider_id]) REFERENCES dbo.[payment_providers] ([id]);
ALTER TABLE dbo.[bank_connections] ADD CONSTRAINT fk_bank_connections_bank_account_id FOREIGN KEY ([bank_account_id]) REFERENCES dbo.[tenant_bank_accounts] ([id]);
ALTER TABLE dbo.[payment_methods] ADD CONSTRAINT fk_payment_methods_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[payment_methods] ADD CONSTRAINT fk_payment_methods_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[payment_methods] ADD CONSTRAINT fk_payment_methods_bank_account_id FOREIGN KEY ([bank_account_id]) REFERENCES dbo.[tenant_bank_accounts] ([id]);
ALTER TABLE dbo.[payment_methods] ADD CONSTRAINT fk_payment_methods_bank_connection_id FOREIGN KEY ([bank_connection_id]) REFERENCES dbo.[bank_connections] ([id]);
ALTER TABLE dbo.[registers] ADD CONSTRAINT fk_registers_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[registers] ADD CONSTRAINT fk_registers_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[register_sessions] ADD CONSTRAINT fk_register_sessions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[register_sessions] ADD CONSTRAINT fk_register_sessions_register_id FOREIGN KEY ([register_id]) REFERENCES dbo.[registers] ([id]);
ALTER TABLE dbo.[register_sessions] ADD CONSTRAINT fk_register_sessions_opened_by FOREIGN KEY ([opened_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[register_sessions] ADD CONSTRAINT fk_register_sessions_closed_by FOREIGN KEY ([closed_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[register_session_counts] ADD CONSTRAINT fk_register_session_counts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[register_session_counts] ADD CONSTRAINT fk_register_session_counts_session_id FOREIGN KEY ([session_id]) REFERENCES dbo.[register_sessions] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[register_session_counts] ADD CONSTRAINT fk_register_session_counts_payment_method_id FOREIGN KEY ([payment_method_id]) REFERENCES dbo.[payment_methods] ([id]);
ALTER TABLE dbo.[register_session_counts] ADD CONSTRAINT fk_register_session_counts_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[cash_movements] ADD CONSTRAINT fk_cash_movements_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[cash_movements] ADD CONSTRAINT fk_cash_movements_session_id FOREIGN KEY ([session_id]) REFERENCES dbo.[register_sessions] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[cash_movements] ADD CONSTRAINT fk_cash_movements_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[cash_movements] ADD CONSTRAINT fk_cash_movements_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[carts] ADD CONSTRAINT fk_carts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[carts] ADD CONSTRAINT fk_carts_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[carts] ADD CONSTRAINT fk_carts_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[carts] ADD CONSTRAINT fk_carts_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]);
ALTER TABLE dbo.[cart_items] ADD CONSTRAINT fk_cart_items_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[cart_items] ADD CONSTRAINT fk_cart_items_cart_id FOREIGN KEY ([cart_id]) REFERENCES dbo.[carts] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[cart_items] ADD CONSTRAINT fk_cart_items_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_pickup_location_id FOREIGN KEY ([pickup_location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_register_session_id FOREIGN KEY ([register_session_id]) REFERENCES dbo.[register_sessions] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_dining_table_id FOREIGN KEY ([dining_table_id]) REFERENCES dbo.[dining_tables] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_sales_agent_id FOREIGN KEY ([sales_agent_id]) REFERENCES dbo.[sales_agents] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_delivery_zone_id FOREIGN KEY ([delivery_zone_id]) REFERENCES dbo.[delivery_zones] ([id]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[orders] ADD CONSTRAINT fk_orders_exchange_rate_id FOREIGN KEY ([exchange_rate_id]) REFERENCES dbo.[exchange_rates] ([id]);
ALTER TABLE dbo.[order_items] ADD CONSTRAINT fk_order_items_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[order_items] ADD CONSTRAINT fk_order_items_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[order_items] ADD CONSTRAINT fk_order_items_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[order_items] ADD CONSTRAINT fk_order_items_tax_rate_id FOREIGN KEY ([tax_rate_id]) REFERENCES dbo.[tax_rates] ([id]);
ALTER TABLE dbo.[order_item_modifiers] ADD CONSTRAINT fk_order_item_modifiers_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[order_item_modifiers] ADD CONSTRAINT fk_order_item_modifiers_order_item_id FOREIGN KEY ([order_item_id]) REFERENCES dbo.[order_items] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[order_item_modifiers] ADD CONSTRAINT fk_order_item_modifiers_modifier_option_id FOREIGN KEY ([modifier_option_id]) REFERENCES dbo.[modifier_options] ([id]);
ALTER TABLE dbo.[order_status_history] ADD CONSTRAINT fk_order_status_history_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[order_status_history] ADD CONSTRAINT fk_order_status_history_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[order_status_history] ADD CONSTRAINT fk_order_status_history_changed_by FOREIGN KEY ([changed_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[order_routing_rules] ADD CONSTRAINT fk_order_routing_rules_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fulfillment_orders] ADD CONSTRAINT fk_fulfillment_orders_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fulfillment_orders] ADD CONSTRAINT fk_fulfillment_orders_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fulfillment_orders] ADD CONSTRAINT fk_fulfillment_orders_assigned_location_id FOREIGN KEY ([assigned_location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[fulfillment_order_lines] ADD CONSTRAINT fk_fulfillment_order_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fulfillment_order_lines] ADD CONSTRAINT fk_fulfillment_order_lines_fulfillment_order_id FOREIGN KEY ([fulfillment_order_id]) REFERENCES dbo.[fulfillment_orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fulfillment_order_lines] ADD CONSTRAINT fk_fulfillment_order_lines_order_item_id FOREIGN KEY ([order_item_id]) REFERENCES dbo.[order_items] ([id]);
ALTER TABLE dbo.[fulfillment_order_lines] ADD CONSTRAINT fk_fulfillment_order_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[fulfillments] ADD CONSTRAINT fk_fulfillments_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fulfillments] ADD CONSTRAINT fk_fulfillments_fulfillment_order_id FOREIGN KEY ([fulfillment_order_id]) REFERENCES dbo.[fulfillment_orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fulfillments] ADD CONSTRAINT fk_fulfillments_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[fulfillments] ADD CONSTRAINT fk_fulfillments_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[fulfillment_lines] ADD CONSTRAINT fk_fulfillment_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fulfillment_lines] ADD CONSTRAINT fk_fulfillment_lines_fulfillment_id FOREIGN KEY ([fulfillment_id]) REFERENCES dbo.[fulfillments] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fulfillment_lines] ADD CONSTRAINT fk_fulfillment_lines_fulfillment_order_line_id FOREIGN KEY ([fulfillment_order_line_id]) REFERENCES dbo.[fulfillment_order_lines] ([id]);
ALTER TABLE dbo.[inventory_commitments] ADD CONSTRAINT fk_inventory_commitments_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[inventory_commitments] ADD CONSTRAINT fk_inventory_commitments_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[inventory_commitments] ADD CONSTRAINT fk_inventory_commitments_fulfillment_order_line_id FOREIGN KEY ([fulfillment_order_line_id]) REFERENCES dbo.[fulfillment_order_lines] ([id]);
ALTER TABLE dbo.[inventory_commitments] ADD CONSTRAINT fk_inventory_commitments_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[inventory_commitments] ADD CONSTRAINT fk_inventory_commitments_location_id FOREIGN KEY ([location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_payment_method_id FOREIGN KEY ([payment_method_id]) REFERENCES dbo.[payment_methods] ([id]);
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_bank_connection_id FOREIGN KEY ([bank_connection_id]) REFERENCES dbo.[bank_connections] ([id]);
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[payment_intents] ADD CONSTRAINT fk_payment_intents_payer_bank_code FOREIGN KEY ([payer_bank_code]) REFERENCES dbo.[banks] ([code]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_transactions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_transactions_bank_connection_id FOREIGN KEY ([bank_connection_id]) REFERENCES dbo.[bank_connections] ([id]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_transactions_bank_account_id FOREIGN KEY ([bank_account_id]) REFERENCES dbo.[tenant_bank_accounts] ([id]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_transactions_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_transactions_payer_bank_code FOREIGN KEY ([payer_bank_code]) REFERENCES dbo.[banks] ([code]);
ALTER TABLE dbo.[bank_transactions] ADD CONSTRAINT fk_bank_tx_payment FOREIGN KEY ([matched_payment_id]) REFERENCES dbo.[payments] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_payment_method_id FOREIGN KEY ([payment_method_id]) REFERENCES dbo.[payment_methods] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_payment_intent_id FOREIGN KEY ([payment_intent_id]) REFERENCES dbo.[payment_intents] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_bank_transaction_id FOREIGN KEY ([bank_transaction_id]) REFERENCES dbo.[bank_transactions] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_register_session_id FOREIGN KEY ([register_session_id]) REFERENCES dbo.[register_sessions] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_change_currency FOREIGN KEY ([change_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_proof_media_id FOREIGN KEY ([proof_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_verified_by FOREIGN KEY ([verified_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[payments] ADD CONSTRAINT fk_payments_return_id FOREIGN KEY ([return_id]) REFERENCES dbo.[returns] ([id]);
ALTER TABLE dbo.[bank_webhook_events] ADD CONSTRAINT fk_bank_webhook_events_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[bank_webhook_events] ADD CONSTRAINT fk_bank_webhook_events_provider_id FOREIGN KEY ([provider_id]) REFERENCES dbo.[payment_providers] ([id]);
ALTER TABLE dbo.[bank_webhook_events] ADD CONSTRAINT fk_bank_webhook_events_bank_connection_id FOREIGN KEY ([bank_connection_id]) REFERENCES dbo.[bank_connections] ([id]);
ALTER TABLE dbo.[bank_api_calls] ADD CONSTRAINT fk_bank_api_calls_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[bank_api_calls] ADD CONSTRAINT fk_bank_api_calls_bank_connection_id FOREIGN KEY ([bank_connection_id]) REFERENCES dbo.[bank_connections] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[bank_api_calls] ADD CONSTRAINT fk_bank_api_calls_payment_intent_id FOREIGN KEY ([payment_intent_id]) REFERENCES dbo.[payment_intents] ([id]) ON DELETE SET NULL;
ALTER TABLE dbo.[wallet_transactions] ADD CONSTRAINT fk_wallet_transactions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[wallet_transactions] ADD CONSTRAINT fk_wallet_transactions_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[wallet_transactions] ADD CONSTRAINT fk_wallet_transactions_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[wallet_transactions] ADD CONSTRAINT fk_wallet_transactions_payment_id FOREIGN KEY ([payment_id]) REFERENCES dbo.[payments] ([id]);
ALTER TABLE dbo.[wallet_transactions] ADD CONSTRAINT fk_wallet_transactions_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[gift_cards] ADD CONSTRAINT fk_gift_cards_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[gift_cards] ADD CONSTRAINT fk_gift_cards_currency FOREIGN KEY ([currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[gift_cards] ADD CONSTRAINT fk_gift_cards_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]);
ALTER TABLE dbo.[gift_cards] ADD CONSTRAINT fk_gift_cards_issued_order_id FOREIGN KEY ([issued_order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[gift_cards] ADD CONSTRAINT fk_gift_cards_issued_by FOREIGN KEY ([issued_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[gift_card_transactions] ADD CONSTRAINT fk_gift_card_transactions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[gift_card_transactions] ADD CONSTRAINT fk_gift_card_transactions_gift_card_id FOREIGN KEY ([gift_card_id]) REFERENCES dbo.[gift_cards] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[gift_card_transactions] ADD CONSTRAINT fk_gift_card_transactions_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[gift_card_transactions] ADD CONSTRAINT fk_gift_card_transactions_payment_id FOREIGN KEY ([payment_id]) REFERENCES dbo.[payments] ([id]);
ALTER TABLE dbo.[fiscal_settings] ADD CONSTRAINT fk_fiscal_settings_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[document_sequences] ADD CONSTRAINT fk_document_sequences_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_related_document_id FOREIGN KEY ([related_document_id]) REFERENCES dbo.[fiscal_documents] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_reference_currency FOREIGN KEY ([reference_currency]) REFERENCES dbo.[currencies] ([code]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_pdf_media_id FOREIGN KEY ([pdf_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[fiscal_documents] ADD CONSTRAINT fk_fiscal_documents_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[fiscal_document_lines] ADD CONSTRAINT fk_fiscal_document_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fiscal_document_lines] ADD CONSTRAINT fk_fiscal_document_lines_fiscal_document_id FOREIGN KEY ([fiscal_document_id]) REFERENCES dbo.[fiscal_documents] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fiscal_document_lines] ADD CONSTRAINT fk_fiscal_document_lines_order_item_id FOREIGN KEY ([order_item_id]) REFERENCES dbo.[order_items] ([id]);
ALTER TABLE dbo.[fiscal_document_lines] ADD CONSTRAINT fk_fiscal_document_lines_variant_id FOREIGN KEY ([variant_id]) REFERENCES dbo.[product_variants] ([id]);
ALTER TABLE dbo.[fiscal_document_taxes] ADD CONSTRAINT fk_fiscal_document_taxes_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fiscal_document_taxes] ADD CONSTRAINT fk_fiscal_document_taxes_fiscal_document_id FOREIGN KEY ([fiscal_document_id]) REFERENCES dbo.[fiscal_documents] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[fiscal_provider_logs] ADD CONSTRAINT fk_fiscal_provider_logs_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[fiscal_provider_logs] ADD CONSTRAINT fk_fiscal_provider_logs_fiscal_document_id FOREIGN KEY ([fiscal_document_id]) REFERENCES dbo.[fiscal_documents] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[sales_commissions] ADD CONSTRAINT fk_sales_commissions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[sales_commissions] ADD CONSTRAINT fk_sales_commissions_sales_agent_id FOREIGN KEY ([sales_agent_id]) REFERENCES dbo.[sales_agents] ([id]);
ALTER TABLE dbo.[sales_commissions] ADD CONSTRAINT fk_sales_commissions_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[sales_commissions] ADD CONSTRAINT fk_sales_commissions_fiscal_document_id FOREIGN KEY ([fiscal_document_id]) REFERENCES dbo.[fiscal_documents] ([id]);
ALTER TABLE dbo.[withholding_receipts] ADD CONSTRAINT fk_withholding_receipts_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[withholding_receipts] ADD CONSTRAINT fk_withholding_receipts_customer_id FOREIGN KEY ([customer_id]) REFERENCES dbo.[customers] ([id]);
ALTER TABLE dbo.[withholding_receipts] ADD CONSTRAINT fk_withholding_receipts_fiscal_document_id FOREIGN KEY ([fiscal_document_id]) REFERENCES dbo.[fiscal_documents] ([id]);
ALTER TABLE dbo.[withholding_receipts] ADD CONSTRAINT fk_withholding_receipts_file_media_id FOREIGN KEY ([file_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_order_id FOREIGN KEY ([order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_received_at_location_id FOREIGN KEY ([received_at_location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_exchange_order_id FOREIGN KEY ([exchange_order_id]) REFERENCES dbo.[orders] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_credit_note_id FOREIGN KEY ([credit_note_id]) REFERENCES dbo.[fiscal_documents] ([id]);
ALTER TABLE dbo.[returns] ADD CONSTRAINT fk_returns_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[return_lines] ADD CONSTRAINT fk_return_lines_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[return_lines] ADD CONSTRAINT fk_return_lines_return_id FOREIGN KEY ([return_id]) REFERENCES dbo.[returns] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[return_lines] ADD CONSTRAINT fk_return_lines_order_item_id FOREIGN KEY ([order_item_id]) REFERENCES dbo.[order_items] ([id]);
ALTER TABLE dbo.[return_lines] ADD CONSTRAINT fk_return_lines_restock_location_id FOREIGN KEY ([restock_location_id]) REFERENCES dbo.[locations] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_logo_media_id FOREIGN KEY ([logo_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_banner_media_id FOREIGN KEY ([banner_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_favicon_media_id FOREIGN KEY ([favicon_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_heading_background_media_id FOREIGN KEY ([heading_background_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[storefront_settings] ADD CONSTRAINT fk_storefront_settings_og_image_media_id FOREIGN KEY ([og_image_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[themes] ADD CONSTRAINT fk_themes_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[data_sources] ADD CONSTRAINT fk_data_sources_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[builder_components] ADD CONSTRAINT fk_builder_components_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[builder_components] ADD CONSTRAINT fk_builder_components_data_source_id FOREIGN KEY ([data_source_id]) REFERENCES dbo.[data_sources] ([id]);
ALTER TABLE dbo.[pages] ADD CONSTRAINT fk_pages_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[pages] ADD CONSTRAINT fk_pages_theme_id FOREIGN KEY ([theme_id]) REFERENCES dbo.[themes] ([id]);
ALTER TABLE dbo.[pages] ADD CONSTRAINT fk_pages_og_image_media_id FOREIGN KEY ([og_image_media_id]) REFERENCES dbo.[media] ([id]);
ALTER TABLE dbo.[pages] ADD CONSTRAINT fk_pages_published FOREIGN KEY ([published_version_id]) REFERENCES dbo.[page_versions] ([id]);
ALTER TABLE dbo.[page_versions] ADD CONSTRAINT fk_page_versions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[page_versions] ADD CONSTRAINT fk_page_versions_page_id FOREIGN KEY ([page_id]) REFERENCES dbo.[pages] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[page_versions] ADD CONSTRAINT fk_page_versions_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[navigation_menus] ADD CONSTRAINT fk_navigation_menus_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[url_redirects] ADD CONSTRAINT fk_url_redirects_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[api_clients] ADD CONSTRAINT fk_api_clients_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[api_clients] ADD CONSTRAINT fk_api_clients_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[event_outbox] ADD CONSTRAINT fk_event_outbox_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[webhook_subscriptions] ADD CONSTRAINT fk_webhook_subscriptions_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[webhook_subscriptions] ADD CONSTRAINT fk_webhook_subscriptions_api_client_id FOREIGN KEY ([api_client_id]) REFERENCES dbo.[api_clients] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[webhook_deliveries] ADD CONSTRAINT fk_webhook_deliveries_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[webhook_deliveries] ADD CONSTRAINT fk_webhook_deliveries_subscription_id FOREIGN KEY ([subscription_id]) REFERENCES dbo.[webhook_subscriptions] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[webhook_deliveries] ADD CONSTRAINT fk_webhook_deliveries_event_id FOREIGN KEY ([event_id]) REFERENCES dbo.[event_outbox] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[page_views] ADD CONSTRAINT fk_page_views_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_views] ADD CONSTRAINT fk_product_views_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[product_views] ADD CONSTRAINT fk_product_views_product_id FOREIGN KEY ([product_id]) REFERENCES dbo.[products] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[reports] ADD CONSTRAINT fk_reports_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[reports] ADD CONSTRAINT fk_reports_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[reports] ADD CONSTRAINT fk_reports_last_executed_by FOREIGN KEY ([last_executed_by]) REFERENCES dbo.[users] ([id]);
ALTER TABLE dbo.[report_queries] ADD CONSTRAINT fk_report_queries_report_id FOREIGN KEY ([report_id]) REFERENCES dbo.[reports] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[report_variables] ADD CONSTRAINT fk_report_variables_report_id FOREIGN KEY ([report_id]) REFERENCES dbo.[reports] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[report_access] ADD CONSTRAINT fk_report_access_report_id FOREIGN KEY ([report_id]) REFERENCES dbo.[reports] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[report_access] ADD CONSTRAINT fk_report_access_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[report_access] ADD CONSTRAINT fk_report_access_user_id FOREIGN KEY ([user_id]) REFERENCES dbo.[users] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[report_access] ADD CONSTRAINT fk_report_access_role_id FOREIGN KEY ([role_id]) REFERENCES dbo.[roles] ([id]) ON DELETE CASCADE;
ALTER TABLE dbo.[custom_blocks] ADD CONSTRAINT fk_custom_blocks_tenant_id FOREIGN KEY ([tenant_id]) REFERENCES dbo.[tenants] ([id]);
ALTER TABLE dbo.[custom_blocks] ADD CONSTRAINT fk_custom_blocks_created_by FOREIGN KEY ([created_by]) REFERENCES dbo.[users] ([id]);
GO

-- Cascadas degradadas a NO ACTION por restricción de SQL Server (rutas múltiples/ciclos):
--   product_media.variant_id -> product_variants (CASCADE)
--   fulfillment_order_lines.order_item_id -> order_items (CASCADE)
--   inventory_commitments.fulfillment_order_line_id -> fulfillment_order_lines (CASCADE)
