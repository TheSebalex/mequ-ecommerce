-- =====================================================================
--  PLATAFORMA COMERCIO UNIFICADO (SaaS multi-tenant) — PostgreSQL 16+
--  Catálogo digital + E-commerce + POS onsite + Inventario +
--  Page builder + SEO + Facturación fiscal (SENIAT) + Suscripciones
--
--  Fusiona:
--    (A) Sistema de catálogos digitales (MSSQL)  -> tablas marcadas [CAT]
--    (B) Bosquejo de facturación (PostgreSQL)    -> tablas marcadas [FAC]
--    Tablas nuevas                               -> [NUEVO]
--
--  Convenciones
--    * PK uuid (gen_random_uuid). Recomendado: generar UUIDv7 en la app.
--    * Toda tabla de un comercio lleva tenant_id + Row Level Security.
--    * Importes:  numeric(20,4) en moneda de referencia (USD por defecto)
--                 numeric(20,2) en bolívares (VES)
--                 numeric(20,8) para tasas de cambio
--      Nunca float/money.
--    * Toda transacción guarda la tasa aplicada (snapshot), jamás se
--      recalcula con la tasa del día.
--    * Estados como text + CHECK (más fácil de evolucionar que ENUM).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------
-- 0. Utilidades
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Tenant activo de la sesión (lo fija la app: SET app.tenant_id = '...')
CREATE OR REPLACE FUNCTION fn_current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

-- =====================================================================
-- 1. PLATAFORMA SaaS
-- =====================================================================

-- [CAT currencies] Catálogo global de monedas
CREATE TABLE currencies (
  code        varchar(10) PRIMARY KEY,          -- VES, USD, EUR, USDT, COP
  name        varchar(100) NOT NULL,
  symbol      varchar(10)  NOT NULL,
  decimals    smallint     NOT NULL DEFAULT 2,
  is_fiat     boolean      NOT NULL DEFAULT true,
  is_active   boolean      NOT NULL DEFAULT true
);

-- [NUEVO] Bancos del sistema financiero venezolano (código de 4 dígitos)
CREATE TABLE banks (
  code        char(4) PRIMARY KEY,               -- 0102, 0105, 0134, 0191...
  name        varchar(150) NOT NULL,
  short_name  varchar(50),
  is_active   boolean NOT NULL DEFAULT true
);

-- [NUEVO] Adaptadores de integración (API de un banco, agregador o pasarela).
-- Las capacidades difieren por banco, por eso se modelan como lista.
CREATE TABLE payment_providers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          varchar(50) NOT NULL UNIQUE,     -- bdv_api, mercantil_api, bnc_api, megasoft, binance_pay
  name          varchar(150) NOT NULL,
  kind          varchar(20) NOT NULL CHECK (kind IN ('bank','aggregator','crypto','card_gateway')),
  bank_code     char(4) REFERENCES banks(code),  -- NULL si no es un banco
  capabilities  text[] NOT NULL DEFAULT '{}',
  -- p2c_lookup     verificar un Pago Móvil recibido (referencia/teléfono/monto)
  -- c2p            cobrar con cédula + teléfono + clave OTP del cliente
  -- transfer_lookup verificar una transferencia recibida
  -- statement      listar movimientos de la cuenta (conciliación por lote)
  -- webhook        el proveedor notifica cada crédito
  -- card           cobro con tarjeta
  -- refund         devolución / vuelto por API
  adapter_version varchar(20) NOT NULL DEFAULT '1',
  is_active     boolean NOT NULL DEFAULT true,
  CONSTRAINT ck_provider_caps CHECK (capabilities <@ ARRAY['p2c_lookup','c2p','transfer_lookup',
    'statement','webhook','card','refund']::text[])
);

-- [CAT billing_types] Planes del SaaS
CREATE TABLE plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         varchar(50)  NOT NULL UNIQUE,     -- catalogo, tienda, tienda_pos, pro
  name         varchar(100) NOT NULL,
  description  text,
  features     jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- ej: {"max_products":500,"max_locations":1,"pos":true,"ecommerce":true,
  --      "fiscal":false,"custom_domain":false,"page_builder":true,"staff":3}
  is_public    boolean NOT NULL DEFAULT true,
  is_active    boolean NOT NULL DEFAULT true,
  sort_index   int     NOT NULL DEFAULT 0
);

-- [CAT billing_types: n_months, amount_per_month]
CREATE TABLE plan_prices (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id               uuid NOT NULL REFERENCES plans(id),
  legacy_code           varchar(100) UNIQUE,     -- billing_type_unique
  interval_months       smallint NOT NULL CHECK (interval_months > 0),
  amount_per_month_usd  numeric(20,4) NOT NULL CHECK (amount_per_month_usd >= 0),
  is_active             boolean NOT NULL DEFAULT true,
  UNIQUE (plan_id, interval_months)
);

-- [CAT users (datos del negocio) + FAC tenants] El comercio cliente del SaaS
CREATE TABLE tenants (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_user_id   int UNIQUE,                   -- users.id del sistema de catálogos
  slug             citext NOT NULL UNIQUE,       -- users.company_slug -> subdominio
  trade_name       varchar(255) NOT NULL,        -- users.restaurant_name
  legal_name       varchar(255),
  business_type    varchar(50),                  -- restaurant, retail, farmacia, ferreteria...
  rif              varchar(20),                  -- J-12345678-9 (requerido para facturar)
  fiscal_address   text,                         -- FAC legal_address
  phone            varchar(50),
  email            citext,
  timezone         varchar(64) NOT NULL DEFAULT 'America/Caracas',
  status           varchar(20) NOT NULL DEFAULT 'trial'
                   CHECK (status IN ('trial','active','past_due','suspended','cancelled')),
  is_demo          boolean NOT NULL DEFAULT false,
  onboarding       jsonb NOT NULL DEFAULT '{}'::jsonb, -- {configured, tour_completed, ...}
  admin_notes      text,                         -- notas internas del equipo SaaS
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_tenants_rif CHECK (rif IS NULL OR rif ~ '^[VEJGPC]-?[0-9]{6,9}-?[0-9]?$')
);

-- [FAC tenants.domain] Subdominio propio + dominios personalizados
CREATE TABLE tenant_domains (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hostname     citext NOT NULL UNIQUE,           -- mitienda.plataforma.com / www.mitienda.com
  kind         varchar(20) NOT NULL DEFAULT 'subdomain' CHECK (kind IN ('subdomain','custom')),
  is_primary   boolean NOT NULL DEFAULT false,
  verified_at  timestamptz,
  ssl_status   varchar(20) NOT NULL DEFAULT 'pending'
               CHECK (ssl_status IN ('pending','active','failed')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_tenant_domains_primary ON tenant_domains(tenant_id) WHERE is_primary;

-- [CAT users.start/end_billing_date, free_trial_active, billing_type_unique]
CREATE TABLE subscriptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_price_id         uuid NOT NULL REFERENCES plan_prices(id),
  status                varchar(20) NOT NULL DEFAULT 'trialing'
                        CHECK (status IN ('trialing','active','past_due','cancelled','expired')),
  trial_ends_at         timestamptz,
  current_period_start  timestamptz NOT NULL,
  current_period_end    timestamptz NOT NULL,
  cancel_at             timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_subscriptions_live ON subscriptions(tenant_id)
  WHERE status IN ('trialing','active','past_due');

-- =====================================================================
-- 2. IDENTIDAD Y ACCESO
-- =====================================================================

-- [CAT users (credenciales) + CAT sub_users + FAC users] Identidad global
CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_user_id     int UNIQUE,                 -- users.id (dueño)
  legacy_sub_user_id int UNIQUE,                 -- sub_users.id
  email              citext UNIQUE,
  username           citext UNIQUE,
  password_hash      varchar(500),
  full_name          varchar(255) NOT NULL,
  phone              varchar(50),
  email_verified_at  timestamptz,
  is_platform_admin  boolean NOT NULL DEFAULT false,  -- CAT users.admin
  is_active          boolean NOT NULL DEFAULT true,
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_users_login CHECK (email IS NOT NULL OR username IS NOT NULL)
);

-- [CAT users.email_verification_*, password_reset_*] Tokens fuera de users
CREATE TABLE auth_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     varchar(30) NOT NULL
              CHECK (purpose IN ('email_verification','password_reset','magic_link','invite')),
  token_hash  varchar(255) NOT NULL UNIQUE,      -- guardar hash, nunca el token
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- [FAC roles] tenant_id NULL = rol de sistema (plantilla)
CREATE TABLE roles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid REFERENCES tenants(id) ON DELETE CASCADE,
  code         varchar(50) NOT NULL,             -- owner, admin, cashier, waiter, seller, warehouse
  name         varchar(100) NOT NULL,
  permissions  jsonb NOT NULL DEFAULT '[]'::jsonb,  -- CAT sub_users.permissions / FAC access_map
  is_active    boolean NOT NULL DEFAULT true,
  UNIQUE NULLS NOT DISTINCT (tenant_id, code)
);

-- [CAT sub_users + relación dueño] Pertenencia usuario <-> comercio
CREATE TABLE tenant_members (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id              uuid REFERENCES roles(id),
  is_owner             boolean NOT NULL DEFAULT false,
  pos_pin_hash         varchar(255),             -- FAC users.pin_code (hasheado)
  extra_permissions    jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active            boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

-- [FAC audit_logs] Particionar por mes cuando crezca
CREATE TABLE audit_logs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES users(id),
  action      varchar(50)  NOT NULL,             -- insert/update/delete/login/void_invoice...
  entity      varchar(100) NOT NULL,
  entity_id   varchar(100) NOT NULL,
  old_data    jsonb,
  new_data    jsonb,
  ip_address  inet,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_tenant_time ON audit_logs(tenant_id, created_at DESC);

-- =====================================================================
-- 3. CONFIGURACIÓN DEL COMERCIO, MONEDA E IMPUESTOS
-- =====================================================================

-- [CAT users: currency, custom_rate, hide_bs_prices, allow_sales_without_stock,
--  tables_enabled, print_only_in_progress, ticket_show_prices ...]
CREATE TABLE tenant_settings (
  tenant_id                  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  pricing_currency           varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  settlement_currency        varchar(10) NOT NULL DEFAULT 'VES' REFERENCES currencies(code),
  rate_source                varchar(20) NOT NULL DEFAULT 'BCV'
                             CHECK (rate_source IN ('BCV','custom')),
  ves_rounding_step          numeric(20,2) NOT NULL DEFAULT 0.01, -- redondeo de precios en Bs
  prices_include_tax         boolean NOT NULL DEFAULT true,
  show_ves_prices            boolean NOT NULL DEFAULT true,       -- inverso de hide_bs_prices
  is_special_taxpayer        boolean NOT NULL DEFAULT false,      -- Contribuyente Especial (IGTF 3%)
  igtf_rate                  numeric(6,3) NOT NULL DEFAULT 3.000,
  allow_sales_without_stock  boolean NOT NULL DEFAULT false,
  reservation_minutes        int NOT NULL DEFAULT 30,             -- reserva de stock en pedidos online
  tables_enabled             boolean NOT NULL DEFAULT false,
  kitchen_print_only_in_progress boolean NOT NULL DEFAULT true,
  ticket_show_prices         boolean NOT NULL DEFAULT true,
  default_location_id        uuid,                                -- FK añadida más abajo
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

-- [CAT rates + FAC exchange_rates]
--  tenant_id NULL  => tasa oficial global (BCV), una sola carga para todos
--  tenant_id <> NULL => tasa personalizada del comercio (CAT users.custom_rate)
CREATE TABLE exchange_rates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid REFERENCES tenants(id) ON DELETE CASCADE,
  source          varchar(20) NOT NULL CHECK (source IN ('BCV','custom','bank')),
  base_currency   varchar(10) NOT NULL REFERENCES currencies(code),   -- USD
  quote_currency  varchar(10) NOT NULL DEFAULT 'VES' REFERENCES currencies(code),
  rate            numeric(20,8) NOT NULL CHECK (rate > 0),            -- Bs por 1 USD
  value_date      date NOT NULL,                                       -- "fecha valor" BCV
  effective_from  timestamptz NOT NULL,                                -- desde cuándo se usa
  published_at    timestamptz,
  fetched_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES users(id),
  CONSTRAINT ck_rates_scope CHECK ((source = 'custom') = (tenant_id IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (tenant_id, source, base_currency, quote_currency, effective_from)
);
CREATE INDEX ix_rates_lookup ON exchange_rates(base_currency, quote_currency, source, tenant_id, effective_from DESC);

-- [FAC products.tax_rate] Alícuotas de IVA. tenant_id NULL = sistema
CREATE TABLE tax_rates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE,
  code        varchar(10) NOT NULL,     -- G (general), R (reducida), A (adicional), E (exento)
  name        varchar(100) NOT NULL,
  rate        numeric(6,3) NOT NULL CHECK (rate >= 0),
  is_exempt   boolean NOT NULL DEFAULT false,
  valid_from  date NOT NULL DEFAULT DATE '2000-01-01',
  valid_to    date,
  UNIQUE NULLS NOT DISTINCT (tenant_id, code, valid_from)
);

-- =====================================================================
-- 4. MEDIOS Y SEDES
-- =====================================================================

-- [CAT images]
CREATE TABLE media (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id    int,
  kind         varchar(20) NOT NULL DEFAULT 'image' CHECK (kind IN ('image','video','file')),
  storage_key  varchar(500) NOT NULL,            -- CAT images.handle (ruta en S3/R2)
  mime_type    varchar(100),
  width        int,
  height       int,
  size_bytes   bigint,
  alt_text     varchar(255),                     -- SEO: texto alternativo
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, legacy_id)
);

-- [CAT billing] Pagos de la suscripción del comercio al SaaS
CREATE TABLE subscription_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id  uuid REFERENCES subscriptions(id),
  plan_price_id    uuid REFERENCES plan_prices(id),
  legacy_id        int UNIQUE,
  amount_usd       numeric(20,4) NOT NULL,
  currency_paid    varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  amount_paid      numeric(20,4) NOT NULL,
  exchange_rate    numeric(20,8),
  method           varchar(30) NOT NULL,          -- pago_movil, zelle, usdt, transferencia...
  reference        varchar(100),
  proof_media_id   uuid REFERENCES media(id),     -- CAT billing.voucher (antes base64)
  status           varchar(20) NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','approved','rejected','refunded')),
  period_months    smallint,
  reviewed_by      uuid REFERENCES users(id),
  paid_at          timestamptz NOT NULL DEFAULT now(),
  reviewed_at      timestamptz
);

-- [CAT billing_reminders]
CREATE TABLE subscription_reminders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind       varchar(10) NOT NULL,               -- d7, d3, d1, expired
  end_date   date NOT NULL,
  channel    varchar(20) NOT NULL DEFAULT 'email',
  sent_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, end_date)
);

-- [CAT branches + FAC inventory_locations] Tiendas, depósitos, puntos de retiro
CREATE TABLE locations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_branch_id  int,
  code              varchar(20),
  name              varchar(255) NOT NULL,
  kind              varchar(20) NOT NULL DEFAULT 'store'
                    CHECK (kind IN ('store','warehouse','virtual')),
  address           text,
  city              varchar(100),
  state             varchar(100),
  phone             varchar(50),
  latitude          numeric(9,6),
  longitude         numeric(9,6),
  -- Capacidades de la sede (equivalente a "locations" de Shopify)
  sells_in_person   boolean NOT NULL DEFAULT true,   -- tiene POS
  fulfills_online   boolean NOT NULL DEFAULT true,   -- puede despachar pedidos online
  ships_orders      boolean NOT NULL DEFAULT true,   -- envío nacional (MRW, Zoom, Tealca...)
  local_delivery    boolean NOT NULL DEFAULT false,  -- delivery propio por zonas
  is_pickup_point   boolean NOT NULL DEFAULT true,   -- retiro en tienda
  pickup_ready_minutes int NOT NULL DEFAULT 60,      -- tiempo estimado para "listo para retirar"
  routing_priority  int NOT NULL DEFAULT 100,        -- menor = se prueba primero al enrutar
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
ALTER TABLE tenant_settings
  ADD CONSTRAINT fk_settings_location FOREIGN KEY (default_location_id) REFERENCES locations(id);

-- [NUEVO] Canales de venta (Shopify: "sales channels"). Un producto se publica
-- por canal; el pedido registra en qué canal se originó.
CREATE TABLE sales_channels (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       varchar(20) NOT NULL CHECK (code IN
             ('online_store','pos','whatsapp','b2b','marketplace','api')),
  name       varchar(100) NOT NULL,
  is_active  boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code)
);

-- [NUEVO] Staff por sede (Shopify POS: el personal se asigna a ubicaciones)
CREATE TABLE member_locations (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  member_id    uuid NOT NULL REFERENCES tenant_members(id) ON DELETE CASCADE,
  location_id  uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  role_id      uuid REFERENCES roles(id),   -- rol distinto en esa sede (ej. gerente en una, cajero en otra)
  PRIMARY KEY (member_id, location_id)
);

-- =====================================================================
-- 5. CATÁLOGO
-- =====================================================================

CREATE TABLE brands (                                    -- [NUEVO] útil para SEO/filtros
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       varchar(150) NOT NULL,
  slug       citext NOT NULL,
  logo_id    uuid REFERENCES media(id),
  UNIQUE (tenant_id, slug)
);

-- [CAT categories + FAC categories(parent_id)]
CREATE TABLE categories (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id        int,
  parent_id        uuid REFERENCES categories(id),
  name             varchar(255) NOT NULL,
  slug             citext NOT NULL,
  description      text,
  icon             varchar(50),
  image_id         uuid REFERENCES media(id),
  sort_order       int NOT NULL DEFAULT 0,
  is_featured      boolean NOT NULL DEFAULT false,
  is_visible       boolean NOT NULL DEFAULT true,
  seo_title        varchar(70),
  seo_description  varchar(170),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug),
  UNIQUE (tenant_id, legacy_id)
);

-- [CAT menu_items + FAC products] Ficha comercial (lo que se ve)
CREATE TABLE products (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id            int,
  kind                 varchar(20) NOT NULL DEFAULT 'simple'
                       CHECK (kind IN ('simple','variable','service','combo')),
  name                 varchar(255) NOT NULL,
  slug                 citext NOT NULL,
  description          text,
  short_description    varchar(500),
  brand_id             uuid REFERENCES brands(id),
  primary_category_id  uuid REFERENCES categories(id),
  tax_rate_id          uuid REFERENCES tax_rates(id),     -- NULL = alícuota general
  unit                 varchar(10) NOT NULL DEFAULT 'unit', -- unit, kg, g, l, m
  is_weighable         boolean NOT NULL DEFAULT false,    -- FAC is_weighable (charcutería, granos)
  track_inventory      boolean NOT NULL DEFAULT false,    -- CAT inventariable
  status               varchar(10) NOT NULL DEFAULT 'active'
                       CHECK (status IN ('draft','active','archived')),  -- CAT active
  -- La visibilidad por canal vive en product_publications (CAT show_public/private/internal)
  seo_title            varchar(70),
  seo_description      varchar(170),
  search_vector        tsvector GENERATED ALWAYS AS (
                         setweight(to_tsvector('spanish', coalesce(name,'')), 'A') ||
                         setweight(to_tsvector('spanish', coalesce(short_description,'')), 'B') ||
                         setweight(to_tsvector('spanish', coalesce(description,'')), 'C')
                       ) STORED,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,                       -- borrado lógico (hay ventas históricas)
  UNIQUE (tenant_id, slug),
  UNIQUE (tenant_id, legacy_id)
);
CREATE INDEX ix_products_search ON products USING gin(search_vector);
CREATE INDEX ix_products_name_trgm ON products USING gin(name gin_trgm_ops);
CREATE INDEX ix_products_tenant_cat ON products(tenant_id, primary_category_id) WHERE deleted_at IS NULL;

-- [NUEVO] Publicación por canal (Shopify: "product availability by sales channel").
-- Un solo catálogo; cada canal decide qué muestra y desde cuándo.
CREATE TABLE product_publications (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  channel_id    uuid NOT NULL REFERENCES sales_channels(id) ON DELETE CASCADE,
  published_at  timestamptz NOT NULL DEFAULT now(),   -- futuro = publicación programada
  PRIMARY KEY (product_id, channel_id)
);

-- [FAC product_variants + CAT menu_items.price/barcode]
-- Todo producto tiene >= 1 variante (la "default"). Stock, precio y SKU viven aquí.
CREATE TABLE product_variants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id        uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku               varchar(64),
  barcode           varchar(32),                 -- CAT barcode (EAN-13 etc.)
  name              varchar(255),                -- "Talla M / Rojo"; NULL en la default
  attributes        jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {"talla":"M","color":"Rojo"}
  price             numeric(20,4) NOT NULL CHECK (price >= 0),  -- en pricing_currency del tenant
  compare_at_price  numeric(20,4),               -- precio "antes" para ofertas
  cost              numeric(20,4),               -- costo promedio (moneda de referencia)
  weight_grams      int,
  is_default        boolean NOT NULL DEFAULT false,
  is_active         boolean NOT NULL DEFAULT true,
  sort_index        int NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_variants_sku     ON product_variants(tenant_id, sku)     WHERE sku IS NOT NULL;
CREATE UNIQUE INDEX ux_variants_barcode ON product_variants(tenant_id, barcode) WHERE barcode IS NOT NULL;
CREATE UNIQUE INDEX ux_variants_default ON product_variants(product_id) WHERE is_default;

-- [CAT menu_items_categories]
CREATE TABLE product_categories (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id   uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  category_id  uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  sort_index   int NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, category_id)
);

-- [CAT menu_items_images + menu_items.image_id]
CREATE TABLE product_media (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  media_id    uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  variant_id  uuid REFERENCES product_variants(id) ON DELETE CASCADE,
  sort_index  int NOT NULL DEFAULT 0,          -- 0 = imagen principal
  PRIMARY KEY (product_id, media_id)
);

-- [CAT options] Grupos de modificadores reutilizables ("Término", "Extras", "Salsas")
CREATE TABLE modifier_groups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id      int,
  name           varchar(150) NOT NULL,
  selection      varchar(10) NOT NULL DEFAULT 'single' CHECK (selection IN ('single','multiple')),
  min_select     int NOT NULL DEFAULT 0,
  max_select     int,                             -- CAT max_selectable
  price_mode     varchar(10) NOT NULL DEFAULT 'none'
                 CHECK (price_mode IN ('none','add','replace')),
  is_active      boolean NOT NULL DEFAULT true
);

-- [CAT option_values + CAT extras]
CREATE TABLE modifier_options (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id           uuid NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  legacy_id          int,
  legacy_source      varchar(20),                -- 'option_values' | 'extras' | 'options_json'
  name               varchar(150) NOT NULL,
  price_delta        numeric(20,4) NOT NULL DEFAULT 0,
  linked_variant_id  uuid REFERENCES product_variants(id),  -- descuenta inventario si aplica
  sort_index         int NOT NULL DEFAULT 0,
  is_active          boolean NOT NULL DEFAULT true
);

-- [CAT options.menu_item_id / extras.menu_item_id] N:M producto <-> grupo
CREATE TABLE product_modifier_groups (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id    uuid NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  sort_index  int NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, group_id)
);

-- [NUEVO] Listas de precio: mayorista, delivery, por zona/vendedor
CREATE TABLE price_lists (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        varchar(100) NOT NULL,
  currency    varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  channel     varchar(20),                       -- NULL = todos
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, name)
);

CREATE TABLE price_list_items (
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  price_list_id  uuid NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  variant_id     uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  price          numeric(20,4) NOT NULL CHECK (price >= 0),
  min_quantity   numeric(14,3) NOT NULL DEFAULT 1,
  PRIMARY KEY (price_list_id, variant_id, min_quantity)
);

-- [CAT promotions] (menu_items como texto -> tabla promotion_targets)
CREATE TABLE promotions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id         int,
  name              varchar(150) NOT NULL,
  coupon_code       citext,                       -- NULL = automática
  discount_type     varchar(10) NOT NULL DEFAULT 'percent'
                    CHECK (discount_type IN ('percent','amount')),
  value             numeric(20,4) NOT NULL CHECK (value >= 0),
  applies_to        varchar(20) NOT NULL DEFAULT 'items'
                    CHECK (applies_to IN ('all','items','order')),
  channels          text[],                       -- NULL = todos
  min_order_amount  numeric(20,4),
  usage_limit       int,
  starts_at         timestamptz,
  ends_at           timestamptz,
  is_active         boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, coupon_code)
);

CREATE TABLE promotion_targets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  promotion_id  uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  product_id    uuid REFERENCES products(id) ON DELETE CASCADE,
  category_id   uuid REFERENCES categories(id) ON DELETE CASCADE,
  CONSTRAINT ck_promo_target CHECK (num_nonnulls(product_id, category_id) = 1)
);

-- =====================================================================
-- 6. INVENTARIO (libro mayor de movimientos + saldos)
-- =====================================================================

-- [CAT inventory + FAC inventory_levels] Saldo por variante y sede con los
-- estados de Shopify:  on_hand = available + committed + unavailable
--   committed   = apartado para pedidos sin despachar (inventory_commitments)
--   unavailable = damaged + quality_control + safety_stock
--   incoming    = en camino (traslados y órdenes de compra) -> vista v_inventory
-- on_hand baja cuando se DESPACHA (fulfillment), no cuando se vende.
CREATE TABLE inventory_levels (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id       uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  location_id      uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  on_hand          numeric(14,3) NOT NULL DEFAULT 0,
  committed        numeric(14,3) NOT NULL DEFAULT 0,
  damaged          numeric(14,3) NOT NULL DEFAULT 0,
  quality_control  numeric(14,3) NOT NULL DEFAULT 0,
  safety_stock     numeric(14,3) NOT NULL DEFAULT 0,   -- colchón que no se vende online
  available        numeric(14,3) GENERATED ALWAYS AS
                   (on_hand - committed - damaged - quality_control - safety_stock) STORED,
  min_qty          numeric(14,3),                       -- CAT min_qty (alerta de reposición)
  reorder_qty      numeric(14,3),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (variant_id, location_id)
);
CREATE INDEX ix_levels_available ON inventory_levels(tenant_id, variant_id, available);

-- [FAC inventory_batches] Lotes y vencimientos (farmacias, alimentos)
CREATE TABLE inventory_lots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id   uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  location_id  uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  lot_number   varchar(64) NOT NULL,
  expires_on   date,
  quantity     numeric(14,3) NOT NULL DEFAULT 0,
  UNIQUE (variant_id, location_id, lot_number)
);

-- [CAT inventory_entries.supplier -> tabla]
CREATE TABLE suppliers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rif         varchar(20),
  name        varchar(255) NOT NULL,
  phone       varchar(50),
  email       citext,
  notes       text,
  UNIQUE (tenant_id, name)
);

-- [NUEVO] Órdenes de compra (Shopify: purchase orders). Lo pedido y no recibido = incoming.
CREATE TABLE purchase_orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number             varchar(30) NOT NULL,
  supplier_id        uuid NOT NULL REFERENCES suppliers(id),
  destination_id     uuid NOT NULL REFERENCES locations(id),
  status             varchar(12) NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft','ordered','partial','received','cancelled')),
  currency           varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  expected_at        date,
  payment_terms_days int,
  notes              text,
  created_by         uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number)
);

CREATE TABLE purchase_order_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_order_id  uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  variant_id         uuid NOT NULL REFERENCES product_variants(id),
  quantity_ordered   numeric(14,3) NOT NULL CHECK (quantity_ordered > 0),
  quantity_received  numeric(14,3) NOT NULL DEFAULT 0,
  unit_cost          numeric(20,4)
);

-- [CAT inventory_entries] Compras / recepciones de mercancía
CREATE TABLE purchase_receipts (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id                int,
  purchase_order_id        uuid REFERENCES purchase_orders(id),   -- NULL = compra directa
  supplier_id              uuid REFERENCES suppliers(id),
  location_id              uuid NOT NULL REFERENCES locations(id),
  supplier_invoice_number  varchar(100),         -- CAT invoice_reference
  supplier_control_number  varchar(100),         -- para libro de compras
  description              varchar(500),
  currency                 varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  exchange_rate            numeric(20,8),        -- Bs/USD del día de la compra
  subtotal                 numeric(20,4),
  tax_total                numeric(20,4),
  total                    numeric(20,4),        -- CAT total_cost
  received_at              timestamptz NOT NULL DEFAULT now(),
  created_by               uuid REFERENCES users(id)
);

-- [CAT inventory_entries_line]
CREATE TABLE purchase_receipt_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_id   uuid NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  po_line_id   uuid REFERENCES purchase_order_lines(id),
  variant_id   uuid NOT NULL REFERENCES product_variants(id),
  quantity     numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost    numeric(20,4),
  lot_number   varchar(64),
  expires_on   date
);

-- [CAT inventory_adjustments + inventory_outputs + entradas] Kardex único
-- quantity con signo (+ entra, - sale) cambia on_hand. unavailable_delta mueve
-- unidades hacia/desde un estado no vendible sin cambiar on_hand necesariamente
-- (ej. devolución dañada: quantity +1, unavailable_reason damaged, delta +1).
CREATE TABLE inventory_movements (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id      uuid NOT NULL REFERENCES product_variants(id),
  location_id     uuid NOT NULL REFERENCES locations(id),
  lot_id          uuid REFERENCES inventory_lots(id),
  movement_type   varchar(20) NOT NULL CHECK (movement_type IN
                  ('initial','purchase','sale','return','adjustment','waste','count',
                   'transfer_out','transfer_in','production','consumption','state_change')),
  quantity        numeric(14,3) NOT NULL DEFAULT 0,
  unavailable_reason varchar(15) CHECK (unavailable_reason IN ('damaged','quality_control')),
  unavailable_delta  numeric(14,3) NOT NULL DEFAULT 0,
  CONSTRAINT ck_movement_nonzero CHECK (quantity <> 0 OR unavailable_delta <> 0),
  CONSTRAINT ck_movement_reason CHECK ((unavailable_delta = 0) = (unavailable_reason IS NULL)),
  unit_cost       numeric(20,4),
  reference_type  varchar(30),                    -- order, purchase_receipt, transfer...
  reference_id    uuid,
  reason          varchar(255),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_movements_variant ON inventory_movements(tenant_id, variant_id, created_at DESC);
CREATE INDEX ix_movements_ref ON inventory_movements(reference_type, reference_id);

-- [NUEVO] Traslados entre sedes (Shopify: transfers). En tránsito = incoming en destino.
CREATE TABLE stock_transfers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number          varchar(30) NOT NULL,
  origin_id       uuid NOT NULL REFERENCES locations(id),
  destination_id  uuid NOT NULL REFERENCES locations(id),
  status          varchar(12) NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft','in_transit','received','cancelled')),
  reason          varchar(20) NOT NULL DEFAULT 'replenishment'
                  CHECK (reason IN ('replenishment','pickup_order','rebalance','return_to_warehouse')),
  order_id        uuid,                           -- FK abajo: traslado para un retiro en tienda
  shipped_at      timestamptz,
  received_at     timestamptz,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_transfer_locations CHECK (origin_id <> destination_id),
  UNIQUE (tenant_id, number)
);

CREATE TABLE stock_transfer_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transfer_id        uuid NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  variant_id         uuid NOT NULL REFERENCES product_variants(id),
  quantity           numeric(14,3) NOT NULL CHECK (quantity > 0),
  quantity_received  numeric(14,3) NOT NULL DEFAULT 0
);

-- [NUEVO] Conteos cíclicos / toma de inventario por sede
CREATE TABLE inventory_counts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  location_id  uuid NOT NULL REFERENCES locations(id),
  status       varchar(12) NOT NULL DEFAULT 'counting'
               CHECK (status IN ('counting','applied','cancelled')),
  scope        varchar(100),                         -- "pasillo 3", "categoría bebidas"
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  applied_at   timestamptz
);

CREATE TABLE inventory_count_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  count_id        uuid NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
  variant_id      uuid NOT NULL REFERENCES product_variants(id),
  expected        numeric(14,3),                     -- on_hand al iniciar el conteo
  counted         numeric(14,3),
  UNIQUE (count_id, variant_id)
);

-- =====================================================================
-- 7. COMERCIAL: vendedores, zonas, clientes
-- =====================================================================

-- [FAC sales_zones]
CREATE TABLE sales_zones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       varchar(100) NOT NULL,
  UNIQUE (tenant_id, name)
);

-- [FAC sales_agents] (CAT orders.seller_id -> sub_user)
CREATE TABLE sales_agents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  member_id        uuid NOT NULL REFERENCES tenant_members(id) ON DELETE CASCADE,
  zone_id          uuid REFERENCES sales_zones(id),
  commission_rate  numeric(6,3) NOT NULL DEFAULT 0,  -- %
  is_active        boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, member_id)
);

-- [CAT deliveries] Zonas y tarifas de delivery
CREATE TABLE delivery_zones (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id     int,
  location_id   uuid REFERENCES locations(id),   -- CAT branch_id
  name          varchar(100) NOT NULL,
  fee           numeric(20,4) NOT NULL DEFAULT 0, -- CAT rate (moneda de referencia)
  min_order     numeric(20,4),
  eta_minutes   int,
  area_geojson  jsonb,                           -- polígono opcional
  is_active     boolean NOT NULL DEFAULT true
);

-- [FAC customers + CAT orders.client_name/client_document]
CREATE TABLE customers (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_type           char(1) CHECK (document_type IN ('V','E','J','G','P','C')),
  document_number         varchar(20),
  name                    varchar(255) NOT NULL,
  email                   citext,
  phone                   varchar(50),           -- formato E.164 (+58...)
  whatsapp_opt_in         boolean NOT NULL DEFAULT false,
  fiscal_address          text,
  is_special_taxpayer     boolean NOT NULL DEFAULT false, -- agente de retención
  customer_kind           varchar(10) NOT NULL DEFAULT 'person' CHECK (customer_kind IN ('person','company')),
  payment_terms_days      int,                            -- B2B: crédito a N días
  credit_limit            numeric(20,4),                  -- moneda de referencia
  tags                    text[] NOT NULL DEFAULT '{}',
  accepts_marketing       boolean NOT NULL DEFAULT false,
  default_sales_agent_id  uuid REFERENCES sales_agents(id),
  price_list_id           uuid REFERENCES price_lists(id),
  wallet_balance          numeric(20,4) NOT NULL DEFAULT 0,  -- caché del ledger (saldo a favor)
  password_hash           varchar(500),          -- opcional: cuenta en la tienda
  last_login_at           timestamptz,
  notes                   text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_customers_doc ON customers(tenant_id, document_type, document_number)
  WHERE document_number IS NOT NULL;
CREATE INDEX ix_customers_phone ON customers(tenant_id, phone);

CREATE TABLE customer_addresses (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id       uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label             varchar(50),
  address_line      text NOT NULL,
  reference_point   varchar(255),                -- "frente a la panadería..." (muy usado en VE)
  city              varchar(100),
  state             varchar(100),
  latitude          numeric(9,6),
  longitude         numeric(9,6),
  delivery_zone_id  uuid REFERENCES delivery_zones(id),
  is_default        boolean NOT NULL DEFAULT false
);

-- =====================================================================
-- 8. VENTAS OMNICANAL (POS + catálogo + e-commerce + mesas)
-- =====================================================================

-- [CAT restaurant_tables]
CREATE TABLE dining_tables (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  location_id  uuid REFERENCES locations(id),
  name         varchar(100) NOT NULL,
  capacity     int,
  qr_token     varchar(64) UNIQUE,                -- QR en la mesa -> catálogo con mesa preasignada
  is_active    boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, location_id, name)
);

-- [CAT order_comment_presets]
CREATE TABLE order_note_presets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  text       varchar(200) NOT NULL,
  UNIQUE (tenant_id, text)
);

-- =====================================================================
-- 8.a INTEGRACIÓN BANCARIA (verificación automática de cobros)
-- =====================================================================

-- [NUEVO] Cuentas receptoras del comercio
CREATE TABLE tenant_bank_accounts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bank_code           char(4) NOT NULL REFERENCES banks(code),
  holder_name         varchar(255) NOT NULL,
  holder_rif          varchar(20) NOT NULL,      -- RIF/CI del titular (dato de Pago Móvil)
  account_last4       char(4),                   -- nunca el número completo en claro
  account_number_ref  varchar(255),              -- referencia al número completo en el vault
  pago_movil_phone    varchar(20),               -- 04XX-XXXXXXX afiliado a Pago Móvil
  currency            varchar(10) NOT NULL DEFAULT 'VES' REFERENCES currencies(code),
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- [NUEVO] Conexión del comercio con la API de su banco (o agregador)
CREATE TABLE bank_connections (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id            uuid NOT NULL REFERENCES payment_providers(id),
  bank_account_id        uuid REFERENCES tenant_bank_accounts(id),
  environment            varchar(10) NOT NULL DEFAULT 'sandbox'
                         CHECK (environment IN ('sandbox','production')),
  status                 varchar(12) NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','active','degraded','error','revoked')),
  enabled_capabilities   text[] NOT NULL DEFAULT '{}',   -- subconjunto de las del proveedor
  credentials_secret_ref varchar(255) NOT NULL,          -- vault/KMS: client id, secret, certificados
  webhook_secret_ref     varchar(255),
  poll_interval_seconds  int NOT NULL DEFAULT 60,        -- si no hay webhook
  last_success_at        timestamptz,
  last_cursor            varchar(255),                   -- último movimiento leído (statement)
  last_error             text,
  consecutive_failures   int NOT NULL DEFAULT 0,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider_id, bank_account_id)
);

-- [CAT payment_methods] Métodos configurados por el comercio
CREATE TABLE payment_methods (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id          int,
  name               varchar(100) NOT NULL,       -- "Pago Móvil Banesco", "Zelle", "Efectivo $"
  method_type        varchar(20) NOT NULL CHECK (method_type IN
                     ('cash','pago_movil','c2p','bank_transfer','debit_card','credit_card',
                      'zelle','crypto','customer_wallet','gift_card','bnpl','gateway','other')),
  currency           varchar(10) NOT NULL REFERENCES currencies(code),
  bank_account_id    uuid REFERENCES tenant_bank_accounts(id),   -- cuenta que recibe
  bank_connection_id uuid REFERENCES bank_connections(id),       -- API que verifica
  verification_mode  varchar(10) NOT NULL DEFAULT 'manual'
                     CHECK (verification_mode IN ('bank_api','gateway','manual','none')),
                     -- bank_api: confirma la API del banco | none: efectivo / terminal físico
                     -- manual: solo contingencia (banco sin API, Zelle) desde el panel
  igtf_applies       boolean NOT NULL DEFAULT false,  -- método en divisas/cripto; el IGTF se cobra solo
                                                      -- si además tenant_settings.is_special_taxpayer
  requires_reference boolean NOT NULL DEFAULT false,
  requires_proof     boolean NOT NULL DEFAULT false,  -- capture del pago (online)
  account_details    jsonb NOT NULL DEFAULT '{}'::jsonb, -- {"bank":"0134","phone":"0414...","rif":"J-..."}
  gateway_config_ref varchar(255),                -- referencia a secreto en vault (API bancaria)
  available_pos      boolean NOT NULL DEFAULT true,
  available_online   boolean NOT NULL DEFAULT true,
  sort_index         int NOT NULL DEFAULT 0,
  is_active          boolean NOT NULL DEFAULT true
);

-- [NUEVO] Cajas del POS
CREATE TABLE registers (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  location_id            uuid NOT NULL REFERENCES locations(id),
  name                   varchar(100) NOT NULL,
  fiscal_printer_serial  varchar(50),            -- si factura con máquina fiscal
  device_id              varchar(100),           -- para POS offline (sincronización)
  is_active              boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, location_id, name)
);

-- [NUEVO] Turnos de caja (apertura / cierre / arqueo)
CREATE TABLE register_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  register_id  uuid NOT NULL REFERENCES registers(id),
  opened_by    uuid NOT NULL REFERENCES users(id),
  opened_at    timestamptz NOT NULL DEFAULT now(),
  closed_by    uuid REFERENCES users(id),
  closed_at    timestamptz,
  status       varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  notes        text
);
CREATE UNIQUE INDEX ux_register_open ON register_sessions(register_id) WHERE status = 'open';

-- Arqueo por moneda y método (se cuadra Bs, $ y € por separado)
CREATE TABLE register_session_counts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id         uuid NOT NULL REFERENCES register_sessions(id) ON DELETE CASCADE,
  payment_method_id  uuid NOT NULL REFERENCES payment_methods(id),
  currency           varchar(10) NOT NULL REFERENCES currencies(code),
  opening_amount     numeric(20,4) NOT NULL DEFAULT 0,
  expected_amount    numeric(20,4),
  counted_amount     numeric(20,4),
  UNIQUE (session_id, payment_method_id)
);

CREATE TABLE cash_movements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id  uuid NOT NULL REFERENCES register_sessions(id) ON DELETE CASCADE,
  direction   varchar(3) NOT NULL CHECK (direction IN ('in','out')),
  currency    varchar(10) NOT NULL REFERENCES currencies(code),
  amount      numeric(20,4) NOT NULL CHECK (amount > 0),
  reason      varchar(255) NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- [NUEVO] Carrito persistente (online: abandonados; POS: carritos guardados que
-- se retoman en otra caja o sede, como los "saved carts" de Shopify POS)
CREATE TABLE carts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel        varchar(20) NOT NULL DEFAULT 'online_store',
  location_id    uuid REFERENCES locations(id),
  name           varchar(100),                    -- "Sr. Pérez — mesa 4"
  created_by     uuid REFERENCES users(id),
  customer_id    uuid REFERENCES customers(id),
  session_token  varchar(100) NOT NULL,
  status         varchar(12) NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','converted','abandoned')),
  coupon_code    citext,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, session_token)
);

CREATE TABLE cart_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cart_id     uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  variant_id  uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  quantity    numeric(14,3) NOT NULL CHECK (quantity > 0),
  modifiers   jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes       varchar(255)
);

-- [CAT orders + FAC orders] Un solo pedido para todos los canales
CREATE TABLE orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_identifier  varchar(255),
  number             bigint NOT NULL,             -- correlativo legible por comercio (#1024)
  channel            varchar(20) NOT NULL CHECK (channel IN
                     ('online_store','pos','whatsapp','table','b2b','marketplace','api')),
  location_id        uuid REFERENCES locations(id),   -- sede donde se VENDIÓ (POS); NULL online
  pickup_location_id uuid REFERENCES locations(id),   -- sede elegida para retiro
  register_session_id uuid REFERENCES register_sessions(id),
  origin_device_id   varchar(100),                    -- POS que lo creó (ventas offline)
  offline_created_at timestamptz,                     -- hora real en el dispositivo
  dining_table_id    uuid REFERENCES dining_tables(id),
  customer_id        uuid REFERENCES customers(id),
  customer_name      varchar(255),                -- snapshot (CAT client_name)
  customer_document  varchar(30),                 -- snapshot (CAT client_document)
  customer_phone     varchar(50),
  sales_agent_id     uuid REFERENCES sales_agents(id),  -- CAT seller_id
  created_by         uuid REFERENCES users(id),
  status             varchar(20) NOT NULL DEFAULT 'pending' CHECK (status IN
                     ('draft','pending','confirmed','preparing','ready',
                      'out_for_delivery','completed','cancelled')),
  payment_status     varchar(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN
                     ('unpaid','pending_verification','partial','paid','refunded','partially_refunded')),
  fulfillment_status varchar(20) NOT NULL DEFAULT 'unfulfilled' CHECK (fulfillment_status IN
                     ('unfulfilled','partial','fulfilled')),
  fulfillment_type   varchar(20) NOT NULL DEFAULT 'in_store' CHECK (fulfillment_type IN
                     ('in_store','pickup','local_delivery','shipping','dine_in')),
                     -- in_store: se lleva en el momento (POS)
  delivery_zone_id   uuid REFERENCES delivery_zones(id),
  shipping_address   jsonb,
  -- Moneda y tasa congeladas al momento del pedido
  currency           varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  exchange_rate_id   uuid REFERENCES exchange_rates(id),
  exchange_rate      numeric(20,8) NOT NULL,      -- FAC bcv_rate_applied
  subtotal           numeric(20,4) NOT NULL DEFAULT 0,
  discount_total     numeric(20,4) NOT NULL DEFAULT 0,
  tax_total          numeric(20,4) NOT NULL DEFAULT 0,
  shipping_total     numeric(20,4) NOT NULL DEFAULT 0,
  total              numeric(20,4) NOT NULL DEFAULT 0,  -- FAC grand_total_usd
  total_ves          numeric(20,2) NOT NULL DEFAULT 0,
  coupon_code        citext,
  quote_valid_until  timestamptz,                  -- presupuesto (status draft): precio en USD vigente
  payment_due_at     timestamptz,                  -- venta a crédito B2B
  notes              text,
  attribution        jsonb,                        -- utm_*, referrer (conversión por campaña)
  legacy_data        jsonb,                        -- CAT orders.items original (auditoría)
  placed_at          timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      varchar(255),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, legacy_identifier)
);
CREATE INDEX ix_orders_tenant_time ON orders(tenant_id, placed_at DESC);
CREATE INDEX ix_orders_status ON orders(tenant_id, status) WHERE status NOT IN ('completed','cancelled');

-- [FAC order_items + CAT orders.items (JSON) normalizado]
CREATE TABLE order_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id        uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id      uuid REFERENCES product_variants(id),
  product_name    varchar(255) NOT NULL,          -- snapshot
  variant_name    varchar(255),
  sku             varchar(64),
  quantity        numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price      numeric(20,4) NOT NULL,         -- incluye modificadores
  discount_amount numeric(20,4) NOT NULL DEFAULT 0,
  tax_rate_id     uuid REFERENCES tax_rates(id),
  tax_rate        numeric(6,3) NOT NULL DEFAULT 16,
  tax_amount      numeric(20,4) NOT NULL DEFAULT 0,
  line_total      numeric(20,4) NOT NULL,
  is_gift_card    boolean NOT NULL DEFAULT false,
  prep_status     varchar(12) NOT NULL DEFAULT 'pending'
                  CHECK (prep_status IN ('pending','in_progress','done','cancelled')), -- comandas
  notes           varchar(255)
);
CREATE INDEX ix_order_items_order ON order_items(order_id);

CREATE TABLE order_item_modifiers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_item_id       uuid NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  modifier_option_id  uuid REFERENCES modifier_options(id),
  group_name          varchar(150),
  option_name         varchar(150) NOT NULL,
  price_delta         numeric(20,4) NOT NULL DEFAULT 0,
  quantity            int NOT NULL DEFAULT 1
);

CREATE TABLE order_status_history (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id     uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status  varchar(20),
  to_status    varchar(20) NOT NULL,
  changed_by   uuid REFERENCES users(id),
  note         varchar(255),
  created_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE stock_transfers ADD CONSTRAINT fk_transfer_order FOREIGN KEY (order_id) REFERENCES orders(id);

-- ---------------------------------------------------------------------
-- 8.b FULFILLMENT (modelo Shopify): el pedido se divide en órdenes de
-- despacho, una por sede asignada. Así un pedido online puede salir de un
-- depósito, retirarse en otra tienda o despacharse desde el POS.
-- ---------------------------------------------------------------------

-- [NUEVO] Reglas de enrutamiento, se aplican en orden de prioridad
CREATE TABLE order_routing_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  priority    int NOT NULL,
  rule        varchar(20) NOT NULL CHECK (rule IN
              ('minimize_splits','closest_location','location_priority','same_state')),
  is_active   boolean NOT NULL DEFAULT true,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tenant_id, priority)
);

CREATE TABLE fulfillment_orders (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id              uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  assigned_location_id  uuid NOT NULL REFERENCES locations(id),
  delivery_method       varchar(15) NOT NULL CHECK (delivery_method IN
                        ('in_store','pickup','local_delivery','shipping','dine_in')),
  status                varchar(20) NOT NULL DEFAULT 'open' CHECK (status IN
                        ('open','in_progress','ready_for_pickup','on_hold','fulfilled','cancelled')),
  hold_reason           varchar(30) CHECK (hold_reason IN
                        ('awaiting_payment','awaiting_transfer','insufficient_stock','payment_expired','manual')),
  routed_by             varchar(10) NOT NULL DEFAULT 'rules' CHECK (routed_by IN ('rules','pos','manual')),
  ready_at              timestamptz,               -- listo para retirar (aviso al cliente)
  fulfilled_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_fo_location_open ON fulfillment_orders(tenant_id, assigned_location_id, status)
  WHERE status NOT IN ('fulfilled','cancelled');

CREATE TABLE fulfillment_order_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fulfillment_order_id uuid NOT NULL REFERENCES fulfillment_orders(id) ON DELETE CASCADE,
  order_item_id       uuid NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  variant_id          uuid REFERENCES product_variants(id),
  quantity            numeric(14,3) NOT NULL CHECK (quantity > 0),
  fulfilled_quantity  numeric(14,3) NOT NULL DEFAULT 0
);

-- Despacho real: entrega en mostrador, envío con guía o retiro del cliente
CREATE TABLE fulfillments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fulfillment_order_id uuid NOT NULL REFERENCES fulfillment_orders(id) ON DELETE CASCADE,
  location_id          uuid NOT NULL REFERENCES locations(id),
  status               varchar(10) NOT NULL DEFAULT 'success' CHECK (status IN ('success','cancelled')),
  carrier              varchar(50),                -- MRW, Zoom, Tealca, delivery propio
  tracking_number      varchar(100),
  tracking_url         varchar(500),
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fulfillment_lines (
  tenant_id                 uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fulfillment_id            uuid NOT NULL REFERENCES fulfillments(id) ON DELETE CASCADE,
  fulfillment_order_line_id uuid NOT NULL REFERENCES fulfillment_order_lines(id),
  quantity                  numeric(14,3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (fulfillment_id, fulfillment_order_line_id)
);

-- [NUEVO] Stock comprometido (estado "committed" de Shopify) por línea de despacho.
-- Con expires_at = apartado provisional de un pedido online sin pagar.
CREATE TABLE inventory_commitments (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id                  uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  fulfillment_order_line_id uuid REFERENCES fulfillment_order_lines(id) ON DELETE CASCADE,
  variant_id                uuid NOT NULL REFERENCES product_variants(id),
  location_id               uuid NOT NULL REFERENCES locations(id),
  quantity                  numeric(14,3) NOT NULL CHECK (quantity > 0),
  status                    varchar(10) NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active','fulfilled','released','expired')),
  expires_at                timestamptz,             -- NULL = firme (pagado o venta a crédito)
  created_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_commitments_expiry ON inventory_commitments(expires_at) WHERE status = 'active';
CREATE INDEX ix_commitments_order ON inventory_commitments(order_id);

ALTER TABLE payment_methods ADD CONSTRAINT ck_pm_bank_api
  CHECK (verification_mode <> 'bank_api' OR bank_connection_id IS NOT NULL);

-- [NUEVO] Intención de cobro: lo que el sistema ESPERA recibir.
-- Se crea al elegir método en el checkout/POS; el pago real solo nace
-- cuando la API del banco confirma el crédito.
CREATE TABLE payment_intents (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id             uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_method_id    uuid NOT NULL REFERENCES payment_methods(id),
  bank_connection_id   uuid REFERENCES bank_connections(id),
  flow                 varchar(12) NOT NULL CHECK (flow IN ('p2c','c2p','transfer','card','crypto')),
                       -- p2c: el cliente envía Pago Móvil y el sistema lo busca en el banco
                       -- c2p: el comercio debita al cliente con su clave OTP
  currency             varchar(10) NOT NULL REFERENCES currencies(code),
  expected_amount      numeric(20,4) NOT NULL CHECK (expected_amount > 0),   -- en la moneda del pago
  amount_order_currency numeric(20,4) NOT NULL,          -- lo que cubre del pedido
  exchange_rate        numeric(20,8) NOT NULL,            -- congelada al crear la intención
  tolerance            numeric(20,4) NOT NULL DEFAULT 0,  -- diferencia aceptada (redondeos)
  -- Datos que el cliente declara (p2c) o con que se le cobra (c2p)
  payer_document       varchar(20),
  payer_phone          varchar(20),
  payer_bank_code      char(4) REFERENCES banks(code),
  declared_reference   varchar(30),                       -- puede ser parcial (últimos dígitos)
  status               varchar(20) NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN
                       ('awaiting_payment','verifying','succeeded','underpaid','failed',
                        'expired','cancelled','needs_review')),
  failure_reason       varchar(255),
  provider_request_id  varchar(100),                      -- id de la operación C2P en el banco
  idempotency_key      varchar(100) NOT NULL DEFAULT gen_random_uuid()::text,
  verify_attempts      int NOT NULL DEFAULT 0,
  next_verify_at       timestamptz,
  expires_at           timestamptz NOT NULL,              -- vence la cotización (tasa) y la reserva
  succeeded_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX ix_intents_open ON payment_intents(tenant_id, status, next_verify_at)
  WHERE status IN ('awaiting_payment','verifying');

-- [NUEVO] Créditos que reporta el banco (por webhook, consulta puntual o estado de cuenta).
-- Es la fuente de verdad de que el dinero llegó.
CREATE TABLE bank_transactions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bank_connection_id  uuid NOT NULL REFERENCES bank_connections(id),
  bank_account_id     uuid REFERENCES tenant_bank_accounts(id),
  provider_tx_id      varchar(100) NOT NULL,        -- id único del movimiento en el banco
  source              varchar(10) NOT NULL CHECK (source IN ('webhook','lookup','statement','c2p')),
  tx_type             varchar(15) NOT NULL CHECK (tx_type IN
                      ('pago_movil','c2p','transfer','card','deposit','fee','reversal','other')),
  direction           char(1) NOT NULL DEFAULT 'C' CHECK (direction IN ('C','D')),  -- crédito/débito
  currency            varchar(10) NOT NULL DEFAULT 'VES' REFERENCES currencies(code),
  amount              numeric(20,2) NOT NULL CHECK (amount > 0),
  reference           varchar(30),
  payer_document      varchar(20),
  payer_phone         varchar(20),
  payer_bank_code     char(4) REFERENCES banks(code),
  description         varchar(255),
  booked_at           timestamptz NOT NULL,         -- fecha/hora valor en el banco
  received_at         timestamptz NOT NULL DEFAULT now(),
  raw                 jsonb,                        -- respuesta original (sin credenciales)
  match_status        varchar(12) NOT NULL DEFAULT 'unmatched' CHECK (match_status IN
                      ('unmatched','matched','ambiguous','ignored','returned')),
  matched_payment_id  uuid,                         -- FK abajo
  UNIQUE (bank_connection_id, provider_tx_id)
);
CREATE INDEX ix_bank_tx_ref    ON bank_transactions(tenant_id, reference);
CREATE INDEX ix_bank_tx_amount ON bank_transactions(tenant_id, amount, booked_at);
CREATE INDEX ix_bank_tx_open   ON bank_transactions(tenant_id, booked_at) WHERE match_status = 'unmatched';

-- [FAC payments] Pago mixto: varias filas por pedido, cada una en su moneda
CREATE TABLE payments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id              uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_method_id     uuid NOT NULL REFERENCES payment_methods(id),
  payment_intent_id     uuid REFERENCES payment_intents(id),
  bank_transaction_id   uuid UNIQUE REFERENCES bank_transactions(id),  -- un crédito = un solo pago
  register_session_id   uuid REFERENCES register_sessions(id),
  kind                  varchar(10) NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','refund')),
  currency              varchar(10) NOT NULL REFERENCES currencies(code),
  amount                numeric(20,4) NOT NULL CHECK (amount > 0),  -- en la moneda del pago
  exchange_rate         numeric(20,8) NOT NULL,     -- Bs por unidad de la moneda del pago
  amount_ves            numeric(20,2) NOT NULL,
  amount_order_currency numeric(20,4) NOT NULL,     -- lo que abona al total del pedido
  igtf_rate             numeric(6,3) NOT NULL DEFAULT 0,
  igtf_amount           numeric(20,4) NOT NULL DEFAULT 0,   -- en la moneda del pago
  igtf_amount_ves       numeric(20,2) NOT NULL DEFAULT 0,
  change_amount         numeric(20,4) NOT NULL DEFAULT 0,   -- vuelto entregado
  change_currency       varchar(10) REFERENCES currencies(code),
  change_to_wallet      boolean NOT NULL DEFAULT false,      -- vuelto como saldo a favor
  reference             varchar(100),               -- n.º de referencia bancaria
  payer_bank_code       varchar(4),                 -- 0102, 0134, 0105...
  payer_phone           varchar(20),
  payer_document        varchar(20),
  proof_media_id        uuid REFERENCES media(id),
  status                varchar(25) NOT NULL DEFAULT 'confirmed' CHECK (status IN
                        ('pending_verification','confirmed','rejected','refunded')),
  verification_source   varchar(10) CHECK (verification_source IN ('manual','bank_api','gateway')),
  verified_by           uuid REFERENCES users(id),
  verified_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
-- Evita reutilizar la misma referencia de pago móvil/transferencia (fraude frecuente)
CREATE UNIQUE INDEX ux_payments_reference ON payments(tenant_id, payment_method_id, reference)
  WHERE reference IS NOT NULL AND kind = 'payment' AND status <> 'rejected';
CREATE INDEX ix_payments_order ON payments(order_id);

ALTER TABLE bank_transactions ADD CONSTRAINT fk_bank_tx_payment
  FOREIGN KEY (matched_payment_id) REFERENCES payments(id);

-- [NUEVO] Webhooks recibidos de bancos/proveedores (se guardan antes de procesar)
CREATE TABLE bank_webhook_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid REFERENCES tenants(id) ON DELETE CASCADE,   -- NULL hasta identificarlo
  provider_id         uuid NOT NULL REFERENCES payment_providers(id),
  bank_connection_id  uuid REFERENCES bank_connections(id),
  provider_event_id   varchar(150) NOT NULL,
  signature_valid     boolean NOT NULL,
  payload             jsonb NOT NULL,
  status              varchar(12) NOT NULL DEFAULT 'received'
                      CHECK (status IN ('received','processed','rejected','failed')),
  error               text,
  received_at         timestamptz NOT NULL DEFAULT now(),
  processed_at        timestamptz,
  UNIQUE (provider_id, provider_event_id)             -- idempotencia: el mismo aviso no se procesa dos veces
);

-- [NUEVO] Bitácora de llamadas a APIs bancarias (soporte, auditoría, SLA por banco)
CREATE TABLE bank_api_calls (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bank_connection_id  uuid NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
  payment_intent_id   uuid REFERENCES payment_intents(id) ON DELETE SET NULL,
  operation           varchar(30) NOT NULL,      -- p2c_lookup, c2p_charge, statement, refund
  http_status         int,
  outcome             varchar(12) NOT NULL CHECK (outcome IN ('ok','not_found','rejected','error','timeout')),
  request_redacted    jsonb,                     -- sin credenciales ni OTP
  response_redacted   jsonb,
  duration_ms         int,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_bank_calls_conn ON bank_api_calls(bank_connection_id, created_at DESC);

-- [FAC customers.wallet_balance_usd + wallet_transactions] Saldo a favor / crédito
CREATE TABLE wallet_transactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id  uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount       numeric(20,4) NOT NULL,            -- + abono / - consumo (moneda de referencia)
  kind         varchar(20) NOT NULL CHECK (kind IN
               ('change','refund','top_up','purchase','adjustment','credit_sale','credit_payment')),
  order_id     uuid REFERENCES orders(id),
  payment_id   uuid REFERENCES payments(id),
  description  varchar(255),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- [NUEVO] Tarjetas de regalo canjeables en tienda online y POS (en moneda de referencia)
CREATE TABLE gift_cards (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code_hash         varchar(128) NOT NULL,        -- se guarda el hash; el código se muestra una vez
  last_chars        char(4) NOT NULL,
  currency          varchar(10) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  initial_value     numeric(20,4) NOT NULL CHECK (initial_value > 0),
  balance           numeric(20,4) NOT NULL,
  customer_id       uuid REFERENCES customers(id),
  issued_order_id   uuid REFERENCES orders(id),   -- vendida en un pedido (online o POS)
  issued_by         uuid REFERENCES users(id),
  expires_on        date,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code_hash),
  CONSTRAINT ck_gift_balance CHECK (balance >= 0 AND balance <= initial_value)
);

CREATE TABLE gift_card_transactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  gift_card_id  uuid NOT NULL REFERENCES gift_cards(id) ON DELETE CASCADE,
  amount        numeric(20,4) NOT NULL CHECK (amount <> 0),   -- - canje / + recarga o reverso
  order_id      uuid REFERENCES orders(id),
  payment_id    uuid REFERENCES payments(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- 9. FACTURACIÓN FISCAL (SENIAT) — opcional por canal
-- =====================================================================

-- [FAC tenants.seniat_digital_printer_api_key -> config segura]
CREATE TABLE fiscal_settings (
  tenant_id               uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  pos_mode                varchar(20) NOT NULL DEFAULT 'none'
                          CHECK (pos_mode IN ('none','fiscal_printer','digital','preprinted')),
  online_mode             varchar(20) NOT NULL DEFAULT 'none'
                          CHECK (online_mode IN ('none','digital')),
  provider_code           varchar(50),            -- imprenta digital autorizada (adaptador)
  provider_environment    varchar(10) NOT NULL DEFAULT 'sandbox'
                          CHECK (provider_environment IN ('sandbox','production')),
  credentials_secret_ref  varchar(255),           -- ruta en vault/KMS, NUNCA la clave en claro
  invoice_footer          text,
  is_withholding_agent    boolean NOT NULL DEFAULT false,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- [FAC document_sequences] Numeración por tipo y serie (sin huecos: SELECT ... FOR UPDATE)
CREATE TABLE document_sequences (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_type  varchar(20) NOT NULL CHECK (document_type IN
                 ('order','invoice','credit_note','debit_note','delivery_note','receipt',
                  'return','transfer','purchase_order')),
  series         varchar(10) NOT NULL DEFAULT 'A',
  prefix         varchar(10),
  next_number    bigint NOT NULL DEFAULT 1,
  padding        smallint NOT NULL DEFAULT 8,
  UNIQUE (tenant_id, document_type, series)
);

-- [FAC fiscal_documents]
CREATE TABLE fiscal_documents (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id              uuid REFERENCES orders(id),
  document_type         varchar(20) NOT NULL CHECK (document_type IN
                        ('invoice','credit_note','debit_note','delivery_note')),
  issuing_mode          varchar(20) NOT NULL CHECK (issuing_mode IN
                        ('digital','fiscal_printer','preprinted')),
  series                varchar(10) NOT NULL DEFAULT 'A',
  document_number       varchar(30) NOT NULL,
  control_number        varchar(40),               -- asignado por la imprenta digital / máquina
  related_document_id   uuid REFERENCES fiscal_documents(id),  -- notas de crédito/débito
  status                varchar(12) NOT NULL DEFAULT 'draft' CHECK (status IN
                        ('draft','pending','issued','failed','voided')),
  -- Emisor (snapshot)
  emitter_rif           varchar(20) NOT NULL,
  emitter_name          varchar(255) NOT NULL,
  emitter_address       text,
  -- Receptor (snapshot)
  customer_id           uuid REFERENCES customers(id),
  customer_doc_type     char(1),
  customer_doc_number   varchar(20),
  customer_name         varchar(255) NOT NULL,
  customer_address      text,
  -- Montos (la factura se expresa en Bs; referencia en divisa es informativa)
  reference_currency    varchar(10) REFERENCES currencies(code),
  exchange_rate         numeric(20,8) NOT NULL,
  exchange_rate_date    date NOT NULL,
  exempt_amount_ves     numeric(20,2) NOT NULL DEFAULT 0,
  tax_base_ves          numeric(20,2) NOT NULL DEFAULT 0,
  iva_amount_ves        numeric(20,2) NOT NULL DEFAULT 0,
  igtf_base_ves         numeric(20,2) NOT NULL DEFAULT 0,
  igtf_amount_ves       numeric(20,2) NOT NULL DEFAULT 0,
  total_ves             numeric(20,2) NOT NULL,
  total_reference       numeric(20,4),
  -- Integración proveedor
  provider_document_id  varchar(100),
  provider_payload      jsonb,
  pdf_media_id          uuid REFERENCES media(id),
  issued_at             timestamptz,
  voided_at             timestamptz,
  void_reason           varchar(255),
  created_by            uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_type, series, document_number)
);
CREATE INDEX ix_fiscal_docs_period ON fiscal_documents(tenant_id, issued_at);

-- [FAC fiscal_document_items]
CREATE TABLE fiscal_document_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fiscal_document_id  uuid NOT NULL REFERENCES fiscal_documents(id) ON DELETE CASCADE,
  order_item_id       uuid REFERENCES order_items(id),
  variant_id          uuid REFERENCES product_variants(id),
  sku                 varchar(64),
  description         varchar(255) NOT NULL,
  quantity            numeric(14,3) NOT NULL,
  unit_price_ves      numeric(20,2) NOT NULL,
  discount_ves        numeric(20,2) NOT NULL DEFAULT 0,
  tax_code            varchar(10) NOT NULL,      -- G, R, A, E
  tax_rate            numeric(6,3) NOT NULL,
  tax_amount_ves      numeric(20,2) NOT NULL DEFAULT 0,
  line_total_ves      numeric(20,2) NOT NULL
);

-- [NUEVO] Resumen por alícuota (exigido en la representación de la factura)
CREATE TABLE fiscal_document_taxes (
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fiscal_document_id  uuid NOT NULL REFERENCES fiscal_documents(id) ON DELETE CASCADE,
  tax_code            varchar(10) NOT NULL,
  tax_rate            numeric(6,3) NOT NULL,
  base_ves            numeric(20,2) NOT NULL,
  amount_ves          numeric(20,2) NOT NULL,
  PRIMARY KEY (fiscal_document_id, tax_code)
);

-- [NUEVO] Bitácora de llamadas a la imprenta digital (soporte y auditoría)
CREATE TABLE fiscal_provider_logs (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fiscal_document_id  uuid REFERENCES fiscal_documents(id) ON DELETE CASCADE,
  operation           varchar(30) NOT NULL,      -- issue, void, query
  http_status         int,
  request_body        jsonb,
  response_body       jsonb,
  duration_ms         int,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- [FAC sales_commissions] (ahora ligada al pedido; la factura es opcional)
CREATE TABLE sales_commissions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sales_agent_id      uuid NOT NULL REFERENCES sales_agents(id),
  order_id            uuid NOT NULL REFERENCES orders(id),
  fiscal_document_id  uuid REFERENCES fiscal_documents(id),
  base_amount         numeric(20,4) NOT NULL,
  rate                numeric(6,3) NOT NULL,
  amount              numeric(20,4) NOT NULL,     -- moneda de referencia
  status              varchar(10) NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','approved','paid','void')),
  paid_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sales_agent_id, order_id)
);

-- [NUEVO] Comprobantes de retención RECIBIDOS de clientes Contribuyentes Especiales
-- (IVA/ISLR). Lo retenido cuenta como cobrado en la cuenta por cobrar del cliente.
CREATE TABLE withholding_receipts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id         uuid NOT NULL REFERENCES customers(id),
  fiscal_document_id  uuid NOT NULL REFERENCES fiscal_documents(id),
  tax                 varchar(4) NOT NULL CHECK (tax IN ('IVA','ISLR')),
  receipt_number      varchar(30) NOT NULL,         -- número del comprobante del agente
  receipt_date        date NOT NULL,
  fiscal_period       char(7) NOT NULL,             -- AAAA-MM
  base_ves            numeric(20,2) NOT NULL,
  rate                numeric(6,3) NOT NULL,        -- % aplicado según el comprobante
  amount_ves          numeric(20,2) NOT NULL,
  file_media_id       uuid REFERENCES media(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, customer_id, tax, receipt_number)
);

-- ---------------------------------------------------------------------
-- 9.b DEVOLUCIONES Y CAMBIOS ENTRE CANALES (compra online, devuelve en tienda)
-- ---------------------------------------------------------------------
CREATE TABLE returns (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id            uuid NOT NULL REFERENCES orders(id),
  number              varchar(30) NOT NULL,
  channel             varchar(20) NOT NULL CHECK (channel IN ('pos','online_store','backoffice')),
  received_at_location_id uuid REFERENCES locations(id),   -- puede ser otra sede o canal
  status              varchar(12) NOT NULL DEFAULT 'open'
                      CHECK (status IN ('requested','open','closed','declined','cancelled')),
  refund_method       varchar(15) NOT NULL CHECK (refund_method IN
                      ('original','store_credit','gift_card','cash','exchange','none')),
  refund_amount       numeric(20,4) NOT NULL DEFAULT 0,      -- moneda del pedido
  exchange_order_id   uuid REFERENCES orders(id),            -- pedido nuevo del cambio
  credit_note_id      uuid REFERENCES fiscal_documents(id),  -- nota de crédito si hubo factura
  reason_note         varchar(255),
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz,
  UNIQUE (tenant_id, number)
);

CREATE TABLE return_lines (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  return_id            uuid NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  order_item_id        uuid NOT NULL REFERENCES order_items(id),
  quantity             numeric(14,3) NOT NULL CHECK (quantity > 0),
  reason               varchar(20) NOT NULL DEFAULT 'other' CHECK (reason IN
                       ('size','defective','not_as_described','changed_mind','wrong_item','other')),
  condition            varchar(15) NOT NULL DEFAULT 'resellable'
                       CHECK (condition IN ('resellable','damaged','quality_control')),
  restock              boolean NOT NULL DEFAULT true,
  restock_location_id  uuid REFERENCES locations(id)
);

ALTER TABLE payments ADD COLUMN return_id uuid REFERENCES returns(id);

-- =====================================================================
-- 10. TIENDA ONLINE: identidad visual, page builder y SEO
-- =====================================================================

-- [CAT users: logo, banner, slogan, header, heading_*, redes, whatsapp_button,
--  portfolio_mode, image_aspect_ratio, logo_rounded]
CREATE TABLE storefront_settings (
  tenant_id                  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  mode                       varchar(12) NOT NULL DEFAULT 'catalog'
                             CHECK (mode IN ('portfolio','catalog','ecommerce')),
                             -- portfolio: sin precios | catalog: pedido por WhatsApp | ecommerce: checkout
  logo_media_id              uuid REFERENCES media(id),
  banner_media_id            uuid REFERENCES media(id),
  favicon_media_id           uuid REFERENCES media(id),
  heading_background_media_id uuid REFERENCES media(id),
  heading_background_color   varchar(50),
  slogan                     varchar(255),
  header_text                varchar(255),
  heading_content            text,
  logo_rounded               boolean NOT NULL DEFAULT false,
  image_aspect_ratio         varchar(10),        -- '1:1', '4:3'
  whatsapp_number            varchar(20),
  whatsapp_button            boolean NOT NULL DEFAULT true,
  social_links               jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {facebook, instagram, tiktok}
  default_seo_title          varchar(70),
  default_seo_description    varchar(170),
  og_image_media_id          uuid REFERENCES media(id),
  analytics                  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {ga4, meta_pixel, tiktok_pixel}
  robots_txt                 text,
  is_published               boolean NOT NULL DEFAULT true,
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

-- [FAC themes + CAT theme_color/background_color/layout_model]
CREATE TABLE themes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           varchar(100) NOT NULL,
  base_template  varchar(50) NOT NULL DEFAULT 'default',  -- CAT layout_model
  global_styles  jsonb NOT NULL DEFAULT '{}'::jsonb,       -- colores, tipografías, radios
  layout_data    jsonb NOT NULL DEFAULT '{}'::jsonb,       -- header/footer
  is_active      boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_themes_active ON themes(tenant_id) WHERE is_active;

-- [FAC data_sources]
CREATE TABLE data_sources (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference_key  varchar(100) NOT NULL,
  source_type    varchar(20) NOT NULL CHECK (source_type IN
                 ('products','categories','promotions','collection','static','reviews')),
  configuration  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- filtros, orden, límite
  UNIQUE (tenant_id, reference_key)
);

-- [FAC builder_components] tenant_id NULL = componente de la librería global
CREATE TABLE builder_components (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid REFERENCES tenants(id) ON DELETE CASCADE,
  component_type  varchar(50) NOT NULL,           -- hero, product_grid, banner, faq, map...
  name            varchar(100) NOT NULL,
  props_schema    jsonb NOT NULL DEFAULT '{}'::jsonb,
  default_props   jsonb NOT NULL DEFAULT '{}'::jsonb,
  data_source_id  uuid REFERENCES data_sources(id),
  is_active       boolean NOT NULL DEFAULT true
);

-- [FAC pages] + SEO + publicación por versiones
CREATE TABLE pages (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  theme_id              uuid REFERENCES themes(id),
  page_type             varchar(20) NOT NULL DEFAULT 'custom' CHECK (page_type IN
                        ('home','custom','landing','product_template','category_template','legal','blog')),
  title                 varchar(255) NOT NULL,
  route_path            varchar(255) NOT NULL,
  status                varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  draft_data            jsonb NOT NULL DEFAULT '[]'::jsonb,   -- FAC components_data (borrador)
  published_version_id  uuid,                                  -- FK abajo
  seo_title             varchar(70),
  seo_description       varchar(170),
  canonical_url         varchar(500),
  og_image_media_id     uuid REFERENCES media(id),
  noindex               boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, route_path)
);

CREATE TABLE page_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  page_id          uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  version          int NOT NULL,
  components_data  jsonb NOT NULL,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page_id, version)
);
ALTER TABLE pages ADD CONSTRAINT fk_pages_published
  FOREIGN KEY (published_version_id) REFERENCES page_versions(id);

CREATE TABLE navigation_menus (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  handle     varchar(50) NOT NULL,              -- header, footer
  items      jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (tenant_id, handle)
);

-- [NUEVO] Redirecciones 301 (cambios de slug, migración desde el catálogo viejo)
CREATE TABLE url_redirects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  from_path    varchar(500) NOT NULL,
  to_path      varchar(500) NOT NULL,
  status_code  smallint NOT NULL DEFAULT 301 CHECK (status_code IN (301,302,410)),
  hits         int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, from_path)
);

-- =====================================================================
-- 10.b API PÚBLICA, WEBHOOKS Y EVENTOS (ERP, contabilidad, apps)
-- =====================================================================

-- Llaves de API por comercio con alcances (Shopify: custom apps / access scopes)
CREATE TABLE api_clients (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          varchar(100) NOT NULL,             -- "ERP Profit", "Contabilidad"
  key_prefix    char(8) NOT NULL UNIQUE,           -- visible para identificar la llave
  key_hash      varchar(255) NOT NULL,
  scopes        text[] NOT NULL DEFAULT '{}',      -- read_orders, write_inventory, read_customers...
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Outbox transaccional: el evento se escribe en la misma transacción que el
-- cambio, y un worker lo publica (webhooks, colas, sincronización con POS).
CREATE TABLE event_outbox (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  topic         varchar(50) NOT NULL,              -- orders/create, inventory_levels/update...
  entity_id     uuid NOT NULL,
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz
);
CREATE INDEX ix_outbox_pending ON event_outbox(id) WHERE published_at IS NULL;

CREATE TABLE webhook_subscriptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  api_client_id uuid REFERENCES api_clients(id) ON DELETE CASCADE,
  topic         varchar(50) NOT NULL,
  endpoint_url  varchar(500) NOT NULL,
  secret_ref    varchar(255) NOT NULL,             -- firma HMAC; secreto en el vault
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, topic, endpoint_url)
);

CREATE TABLE webhook_deliveries (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id  uuid NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
  event_id         bigint NOT NULL REFERENCES event_outbox(id) ON DELETE CASCADE,
  attempt          int NOT NULL DEFAULT 1,
  status           varchar(10) NOT NULL CHECK (status IN ('success','failed','pending')),
  response_code    int,
  next_retry_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, event_id, attempt)
);

-- =====================================================================
-- 11. ANALÍTICA Y REPORTES
-- =====================================================================

-- [CAT page_views] Particionar por mes en producción (o enviar a ClickHouse)
CREATE TABLE page_views (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      uuid REFERENCES tenants(id) ON DELETE CASCADE,
  app            varchar(20) NOT NULL,           -- storefront, admin, pos
  path           varchar(500) NOT NULL,
  session_id     varchar(64),
  referrer       varchar(500),
  referrer_host  varchar(255),
  utm_source     varchar(255),
  utm_medium     varchar(255),
  utm_campaign   varchar(255),
  utm_term       varchar(255),
  utm_content    varchar(255),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_page_views_time ON page_views USING brin(created_at);
CREATE INDEX ix_page_views_tenant ON page_views(tenant_id, created_at);

-- [CAT product_views]
CREATE TABLE product_views (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  session_id  varchar(64),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_product_views ON product_views(tenant_id, product_id, created_at);

-- [CAT reports] tenant_id NULL = reporte global de la plataforma
CREATE TABLE reports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid REFERENCES tenants(id) ON DELETE CASCADE,
  legacy_id          int UNIQUE,
  title              varchar(100) NOT NULL,
  description        varchar(500),
  content            text,
  configuration      jsonb,
  visible_to_tenants boolean NOT NULL DEFAULT false,
  created_by         uuid REFERENCES users(id),
  last_executed_at   timestamptz,
  last_executed_by   uuid REFERENCES users(id)
);

-- [CAT reports_queries]
CREATE TABLE report_queries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  identifier  varchar(100) NOT NULL,
  name        varchar(255),
  content     text,                 -- SQL; ejecutar con rol de solo lectura + RLS activo
  sort_index  int,
  UNIQUE (report_id, identifier)
);

-- [CAT reports_variables]
CREATE TABLE report_variables (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id     uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  identifier    varchar(100) NOT NULL,
  name          varchar(255),
  var_type      varchar(50),
  query         text,
  multiple      boolean NOT NULL DEFAULT false,
  return_field  varchar(50),
  show_field    varchar(50),
  depends_on    varchar(100),
  UNIQUE (report_id, identifier)
);

-- [CAT users_reports + sub_users_reports] -> un solo control de acceso
CREATE TABLE report_access (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id  uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  tenant_id  uuid REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  role_id    uuid REFERENCES roles(id) ON DELETE CASCADE,
  CONSTRAINT ck_report_access CHECK (num_nonnulls(user_id, role_id) = 1),
  UNIQUE NULLS NOT DISTINCT (report_id, tenant_id, user_id, role_id)
);

-- =====================================================================
-- 12. TRIGGERS Y FUNCIONES DE NEGOCIO
-- =====================================================================

-- updated_at automático
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('CREATE TRIGGER trg_%1$s_updated BEFORE UPDATE ON %1$I
                    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()', t);
  END LOOP;
END $$;

-- Kardex -> saldo: cada movimiento actualiza inventory_levels (y lote si aplica)
CREATE OR REPLACE FUNCTION fn_apply_inventory_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO inventory_levels (tenant_id, variant_id, location_id, on_hand, damaged, quality_control)
  VALUES (NEW.tenant_id, NEW.variant_id, NEW.location_id, NEW.quantity,
          CASE WHEN NEW.unavailable_reason = 'damaged' THEN NEW.unavailable_delta ELSE 0 END,
          CASE WHEN NEW.unavailable_reason = 'quality_control' THEN NEW.unavailable_delta ELSE 0 END)
  ON CONFLICT (variant_id, location_id)
  DO UPDATE SET on_hand         = inventory_levels.on_hand + EXCLUDED.on_hand,
                damaged         = inventory_levels.damaged + EXCLUDED.damaged,
                quality_control = inventory_levels.quality_control + EXCLUDED.quality_control,
                updated_at      = now();
  IF NEW.lot_id IS NOT NULL THEN
    UPDATE inventory_lots SET quantity = quantity + NEW.quantity WHERE id = NEW.lot_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_inventory_movement AFTER INSERT ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION fn_apply_inventory_movement();

-- Compromisos -> inventory_levels.committed
CREATE OR REPLACE FUNCTION fn_sync_commitment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE delta numeric := 0;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    delta := NEW.quantity;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status <> 'active' THEN
    delta := -OLD.quantity;
  ELSIF TG_OP = 'UPDATE' AND OLD.status <> 'active' AND NEW.status = 'active' THEN
    delta := NEW.quantity;
  END IF;
  IF delta <> 0 THEN
    INSERT INTO inventory_levels (tenant_id, variant_id, location_id, committed)
    VALUES (NEW.tenant_id, NEW.variant_id, NEW.location_id, delta)
    ON CONFLICT (variant_id, location_id)
    DO UPDATE SET committed = inventory_levels.committed + EXCLUDED.committed, updated_at = now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_commitment_sync AFTER INSERT OR UPDATE OF status ON inventory_commitments
  FOR EACH ROW EXECUTE FUNCTION fn_sync_commitment();

-- Saldo de tarjetas de regalo desde su ledger
CREATE OR REPLACE FUNCTION fn_gift_card_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE gift_cards SET balance = balance + NEW.amount WHERE id = NEW.gift_card_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_gift_card_balance AFTER INSERT ON gift_card_transactions
  FOR EACH ROW EXECUTE FUNCTION fn_gift_card_balance();

-- Outbox: eventos para webhooks/ERP/POS en la misma transacción del cambio
CREATE OR REPLACE FUNCTION fn_emit_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE topic text; payload jsonb;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    topic := CASE WHEN TG_OP = 'INSERT' THEN 'orders/create'
                  WHEN NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN 'orders/cancelled'
                  WHEN NEW.payment_status = 'paid' AND OLD.payment_status <> 'paid' THEN 'orders/paid'
                  WHEN NEW.fulfillment_status <> OLD.fulfillment_status THEN 'orders/fulfillment_updated'
                  ELSE 'orders/updated' END;
    payload := jsonb_build_object('id', NEW.id, 'number', NEW.number, 'channel', NEW.channel,
               'status', NEW.status, 'payment_status', NEW.payment_status,
               'fulfillment_status', NEW.fulfillment_status, 'total', NEW.total, 'currency', NEW.currency);
  ELSIF TG_TABLE_NAME = 'inventory_levels' THEN
    IF TG_OP = 'UPDATE' AND NEW.available = OLD.available AND NEW.on_hand = OLD.on_hand THEN RETURN NEW; END IF;
    topic := 'inventory_levels/update';
    payload := jsonb_build_object('variant_id', NEW.variant_id, 'location_id', NEW.location_id,
               'on_hand', NEW.on_hand, 'available', NEW.available, 'committed', NEW.committed);
  ELSIF TG_TABLE_NAME = 'fulfillments' THEN
    topic := 'fulfillments/create';
    payload := jsonb_build_object('id', NEW.id, 'fulfillment_order_id', NEW.fulfillment_order_id,
               'location_id', NEW.location_id, 'tracking_number', NEW.tracking_number);
  ELSIF TG_TABLE_NAME = 'returns' THEN
    topic := 'returns/' || lower(TG_OP);
    payload := jsonb_build_object('id', NEW.id, 'order_id', NEW.order_id, 'status', NEW.status,
               'refund_amount', NEW.refund_amount);
  END IF;
  INSERT INTO event_outbox (tenant_id, topic, entity_id, payload)
  VALUES (NEW.tenant_id, topic, NEW.id, payload);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_orders_event AFTER INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION fn_emit_event();
CREATE TRIGGER trg_levels_event AFTER INSERT OR UPDATE ON inventory_levels
  FOR EACH ROW EXECUTE FUNCTION fn_emit_event();
CREATE TRIGGER trg_fulfillments_event AFTER INSERT ON fulfillments
  FOR EACH ROW EXECUTE FUNCTION fn_emit_event();
CREATE TRIGGER trg_returns_event AFTER INSERT OR UPDATE OF status ON returns
  FOR EACH ROW EXECUTE FUNCTION fn_emit_event();

-- Tasa vigente para un comercio en un instante (custom si así lo configuró, si no BCV)
CREATE OR REPLACE FUNCTION fn_exchange_rate(p_tenant uuid, p_currency varchar, p_at timestamptz DEFAULT now())
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_currency = 'VES' THEN 1::numeric ELSE (
    SELECT er.rate
    FROM exchange_rates er
    LEFT JOIN tenant_settings ts ON ts.tenant_id = p_tenant
    WHERE er.base_currency = p_currency
      AND er.quote_currency = 'VES'
      AND er.effective_from <= p_at
      AND (
            (coalesce(ts.rate_source,'BCV') = 'custom' AND er.source = 'custom' AND er.tenant_id = p_tenant)
         OR (coalesce(ts.rate_source,'BCV') = 'BCV'    AND er.source = 'BCV'    AND er.tenant_id IS NULL)
      )
    ORDER BY er.effective_from DESC
    LIMIT 1) END
$$;

-- Siguiente número de documento sin huecos (bloquea la fila de la serie)
CREATE OR REPLACE FUNCTION fn_next_document_number(p_tenant uuid, p_type varchar, p_series varchar DEFAULT 'A')
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  INSERT INTO document_sequences (tenant_id, document_type, series)
  VALUES (p_tenant, p_type, p_series)
  ON CONFLICT (tenant_id, document_type, series) DO NOTHING;

  UPDATE document_sequences
     SET next_number = next_number + 1
   WHERE tenant_id = p_tenant AND document_type = p_type AND series = p_series
  RETURNING next_number - 1 INTO n;
  RETURN n;
END $$;

-- Número de pedido automático si la app no lo envía
CREATE OR REPLACE FUNCTION fn_order_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.number IS NULL THEN
    NEW.number := fn_next_document_number(NEW.tenant_id, 'order', 'A');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_order_number BEFORE INSERT ON orders
  FOR EACH ROW EXECUTE FUNCTION fn_order_number();

-- Ledger de monedero -> saldo cacheado en customers
CREATE OR REPLACE FUNCTION fn_wallet_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE customers SET wallet_balance = wallet_balance + NEW.amount WHERE id = NEW.customer_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_wallet_balance AFTER INSERT ON wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION fn_wallet_balance();

-- ---------------------------------------------------------------------
-- Conciliación bancaria
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_digits(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(regexp_replace(coalesce(t,''), '[^0-9]', '', 'g'), '') $$;

-- Candidatos para un crédito bancario, con puntaje y motivos.
-- Regla de uso: confirmar solo si hay UN candidato con score >= 60 y
-- el segundo queda al menos 20 puntos abajo; si no -> 'ambiguous' y revisión.
CREATE OR REPLACE FUNCTION fn_bank_tx_candidates(p_tx uuid)
RETURNS TABLE (intent_id uuid, order_id uuid, score int, reasons text[])
LANGUAGE sql STABLE AS $$
  WITH tx AS (SELECT * FROM bank_transactions WHERE id = p_tx AND direction = 'C')
  SELECT pi.id, pi.order_id, s.score, s.reasons
  FROM tx
  JOIN payment_intents pi
    ON pi.tenant_id = tx.tenant_id
   AND pi.currency = tx.currency
   AND pi.status IN ('awaiting_payment','verifying','needs_review')
   AND (pi.bank_connection_id = tx.bank_connection_id OR pi.bank_connection_id IS NULL)
   AND tx.booked_at >= pi.created_at - interval '10 minutes'
  CROSS JOIN LATERAL (
    SELECT
      CASE WHEN abs(tx.amount - pi.expected_amount) <= pi.tolerance THEN 50
           WHEN tx.amount > pi.expected_amount THEN 25
           ELSE 10 END
    + CASE WHEN length(fn_digits(pi.declared_reference)) >= 4
            AND fn_digits(tx.reference) LIKE '%' || fn_digits(pi.declared_reference) THEN 40 ELSE 0 END
    + CASE WHEN right(fn_digits(pi.payer_phone), 10) = right(fn_digits(tx.payer_phone), 10) THEN 20 ELSE 0 END
    + CASE WHEN fn_digits(pi.payer_document) = fn_digits(tx.payer_document) THEN 20 ELSE 0 END
    + CASE WHEN pi.payer_bank_code = tx.payer_bank_code THEN 5 ELSE 0 END
    - CASE WHEN tx.booked_at > pi.expires_at THEN 15 ELSE 0 END AS score,
      array_remove(ARRAY[
        CASE WHEN abs(tx.amount - pi.expected_amount) <= pi.tolerance THEN 'monto exacto'
             WHEN tx.amount > pi.expected_amount THEN 'sobrepago' ELSE 'monto menor' END,
        CASE WHEN length(fn_digits(pi.declared_reference)) >= 4
              AND fn_digits(tx.reference) LIKE '%' || fn_digits(pi.declared_reference) THEN 'referencia' END,
        CASE WHEN right(fn_digits(pi.payer_phone), 10) = right(fn_digits(tx.payer_phone), 10) THEN 'teléfono' END,
        CASE WHEN fn_digits(pi.payer_document) = fn_digits(tx.payer_document) THEN 'cédula/RIF' END,
        CASE WHEN tx.booked_at > pi.expires_at THEN 'pagado después de vencer' END], NULL) AS reasons
  ) s
  ORDER BY s.score DESC, pi.created_at
$$;

-- Compromete stock para las líneas de una orden de despacho que aún no lo tengan
CREATE OR REPLACE FUNCTION fn_commit_fulfillment_order(p_fo uuid, p_expires timestamptz) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  INSERT INTO inventory_commitments (tenant_id, order_id, fulfillment_order_line_id, variant_id,
                                     location_id, quantity, expires_at)
  SELECT fo.tenant_id, fo.order_id, fol.id, fol.variant_id, fo.assigned_location_id,
         fol.quantity - fol.fulfilled_quantity, p_expires
  FROM fulfillment_order_lines fol
  JOIN fulfillment_orders fo ON fo.id = fol.fulfillment_order_id
  JOIN product_variants v ON v.id = fol.variant_id
  JOIN products p ON p.id = v.product_id AND p.track_inventory
  WHERE fo.id = p_fo AND fol.quantity > fol.fulfilled_quantity
    AND NOT EXISTS (SELECT 1 FROM inventory_commitments c
                    WHERE c.fulfillment_order_line_id = fol.id AND c.status = 'active');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Recalcula payment_status (con devoluciones). Al quedar pagado: el apartado
-- provisional pasa a firme y las órdenes de despacho que esperaban el pago se liberan.
CREATE OR REPLACE FUNCTION fn_refresh_order_payment(p_order uuid) RETURNS varchar
LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; paid_in numeric; refunded numeric; new_status varchar; fo record;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order FOR UPDATE;
  SELECT coalesce(sum(amount_order_currency) FILTER (WHERE kind = 'payment'), 0),
         coalesce(sum(amount_order_currency) FILTER (WHERE kind = 'refund'), 0)
    INTO paid_in, refunded
  FROM payments WHERE order_id = p_order AND status = 'confirmed';
  new_status := CASE
    WHEN refunded > 0 AND refunded >= paid_in - 0.005 THEN 'refunded'
    WHEN refunded > 0 THEN 'partially_refunded'
    WHEN paid_in >= o.total - 0.005 AND o.total > 0 THEN 'paid'
    WHEN paid_in > 0 THEN 'partial'
    WHEN EXISTS (SELECT 1 FROM payments WHERE order_id = p_order AND status = 'pending_verification')
      THEN 'pending_verification'
    ELSE 'unpaid' END;
  UPDATE orders SET payment_status = new_status,
                    status = CASE WHEN new_status = 'paid' AND status = 'pending' THEN 'confirmed'
                                  WHEN new_status = 'paid' AND fulfillment_status = 'fulfilled'
                                       AND status NOT IN ('cancelled') THEN 'completed'
                                  ELSE status END
   WHERE id = p_order;

  IF new_status = 'paid' AND o.payment_status <> 'paid' THEN
    UPDATE inventory_commitments SET expires_at = NULL WHERE order_id = p_order AND status = 'active';
    FOR fo IN SELECT id FROM fulfillment_orders
              WHERE order_id = p_order AND hold_reason IN ('awaiting_payment','payment_expired') LOOP
      PERFORM fn_commit_fulfillment_order(fo.id, NULL);        -- re-apartar si había vencido
      UPDATE fulfillment_orders SET status = 'open', hold_reason = NULL WHERE id = fo.id;
    END LOOP;
  END IF;
  RETURN new_status;
END $$;

-- Recalcula fulfillment_status del pedido desde sus órdenes de despacho
CREATE OR REPLACE FUNCTION fn_refresh_order_fulfillment(p_order uuid) RETURNS varchar
LANGUAGE plpgsql AS $$
DECLARE total_q numeric; done_q numeric; st varchar;
BEGIN
  SELECT coalesce(sum(fol.quantity), 0), coalesce(sum(fol.fulfilled_quantity), 0) INTO total_q, done_q
  FROM fulfillment_order_lines fol JOIN fulfillment_orders fo ON fo.id = fol.fulfillment_order_id
  WHERE fo.order_id = p_order AND fo.status <> 'cancelled';
  st := CASE WHEN total_q > 0 AND done_q >= total_q THEN 'fulfilled'
             WHEN done_q > 0 THEN 'partial' ELSE 'unfulfilled' END;
  UPDATE orders SET fulfillment_status = st,
                    status = CASE WHEN st = 'fulfilled' AND payment_status IN ('paid','partially_refunded')
                                  THEN 'completed' ELSE status END,
                    completed_at = CASE WHEN st = 'fulfilled' AND payment_status IN ('paid','partially_refunded')
                                        THEN coalesce(completed_at, now()) ELSE completed_at END
   WHERE id = p_order;
  RETURN st;
END $$;

-- ENRUTAMIENTO (Shopify "order routing"): crea las órdenes de despacho del pedido.
--  in_store / dine_in -> la sede donde se vendió
--  pickup             -> la sede elegida; si no tiene stock queda esperando un traslado
--  shipping / local_delivery -> reglas: una sola sede que cubra todo (minimize_splits),
--     la más cercana (closest_location) y la prioridad de cada sede; si nadie cubre
--     todo, se divide por línea.
-- Pedidos online sin pagar: el stock queda comprometido con vencimiento y la orden
-- de despacho en espera de pago (no se prepara hasta que el banco confirme).
CREATE OR REPLACE FUNCTION fn_route_order(p_order uuid) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  o orders%ROWTYPE; ts tenant_settings%ROWTYPE; it record;
  v_expires timestamptz; v_hold varchar; v_loc uuid; v_line_loc uuid; v_fo uuid; n_fo int := 0;
  use_split_min boolean; use_closest boolean; lat numeric; lng numeric;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fulfillment_orders WHERE order_id = p_order AND status <> 'cancelled') THEN
    RAISE EXCEPTION 'El pedido % ya fue enrutado', o.number;
  END IF;
  SELECT * INTO ts FROM tenant_settings WHERE tenant_id = o.tenant_id;

  v_expires := CASE WHEN o.payment_status = 'paid' OR o.payment_due_at IS NOT NULL
                         OR o.fulfillment_type IN ('in_store','dine_in') THEN NULL
                    ELSE now() + make_interval(mins => ts.reservation_minutes) END;
  v_hold := CASE WHEN v_expires IS NOT NULL THEN 'awaiting_payment' END;

  -- Reglas activas (por defecto: minimizar divisiones + prioridad de sede)
  use_split_min := NOT EXISTS (SELECT 1 FROM order_routing_rules WHERE tenant_id = o.tenant_id)
                   OR EXISTS (SELECT 1 FROM order_routing_rules WHERE tenant_id = o.tenant_id
                              AND is_active AND rule = 'minimize_splits');
  use_closest := EXISTS (SELECT 1 FROM order_routing_rules WHERE tenant_id = o.tenant_id
                         AND is_active AND rule = 'closest_location');
  lat := (o.shipping_address->>'latitude')::numeric;
  lng := (o.shipping_address->>'longitude')::numeric;

  IF o.fulfillment_type IN ('in_store','dine_in','pickup') THEN
    v_loc := CASE WHEN o.fulfillment_type = 'pickup' THEN o.pickup_location_id
                  ELSE coalesce(o.location_id, ts.default_location_id) END;
    IF v_loc IS NULL THEN RAISE EXCEPTION 'El pedido % no tiene sede asignada', o.number; END IF;
    -- Retiro sin stock suficiente en esa tienda -> esperar traslado
    IF o.fulfillment_type = 'pickup' AND EXISTS (
         SELECT 1 FROM order_items oi
         JOIN product_variants v ON v.id = oi.variant_id
         JOIN products p ON p.id = v.product_id AND p.track_inventory
         LEFT JOIN inventory_levels il ON il.variant_id = oi.variant_id AND il.location_id = v_loc
         WHERE oi.order_id = p_order AND NOT oi.is_gift_card
           AND coalesce(il.available, 0) < oi.quantity) THEN
      v_hold := 'awaiting_transfer';
    END IF;
    INSERT INTO fulfillment_orders (tenant_id, order_id, assigned_location_id, delivery_method,
                                    status, hold_reason, routed_by)
    VALUES (o.tenant_id, p_order, v_loc, o.fulfillment_type,
            CASE WHEN v_hold IS NULL THEN 'open' ELSE 'on_hold' END, v_hold,
            CASE WHEN o.fulfillment_type = 'pickup' THEN 'rules' ELSE 'pos' END)
    RETURNING id INTO v_fo;
    INSERT INTO fulfillment_order_lines (tenant_id, fulfillment_order_id, order_item_id, variant_id, quantity)
    SELECT o.tenant_id, v_fo, oi.id, oi.variant_id, oi.quantity
    FROM order_items oi WHERE oi.order_id = p_order AND NOT oi.is_gift_card;
    PERFORM fn_commit_fulfillment_order(v_fo, v_expires);
    RETURN 1;
  END IF;

  -- Envío o delivery: ¿una sola sede cubre todo?
  IF use_split_min THEN
    SELECT l.id INTO v_loc
    FROM locations l
    WHERE l.tenant_id = o.tenant_id AND l.is_active AND l.fulfills_online
      AND ((o.fulfillment_type = 'shipping' AND l.ships_orders)
        OR (o.fulfillment_type = 'local_delivery' AND l.local_delivery))
      AND NOT EXISTS (
        SELECT 1 FROM order_items oi
        JOIN product_variants v ON v.id = oi.variant_id
        JOIN products p ON p.id = v.product_id AND p.track_inventory
        LEFT JOIN inventory_levels il ON il.variant_id = oi.variant_id AND il.location_id = l.id
        WHERE oi.order_id = p_order AND NOT oi.is_gift_card
          AND coalesce(il.available, 0) < oi.quantity)
    ORDER BY CASE WHEN use_closest AND lat IS NOT NULL AND l.latitude IS NOT NULL
                  THEN (l.latitude - lat)^2 + (l.longitude - lng)^2 END NULLS LAST,
             l.routing_priority, l.created_at
    LIMIT 1;
  END IF;

  FOR it IN SELECT oi.id, oi.variant_id, oi.quantity FROM order_items oi
            WHERE oi.order_id = p_order AND NOT oi.is_gift_card ORDER BY oi.id LOOP
    -- Sede de la línea: la única que cubre todo, o la mejor con stock, o la prioritaria
    v_line_loc := v_loc;
    IF v_line_loc IS NULL THEN
      SELECT l.id INTO v_line_loc
      FROM locations l
      LEFT JOIN inventory_levels il ON il.location_id = l.id AND il.variant_id = it.variant_id
      LEFT JOIN product_variants v ON v.id = it.variant_id
      LEFT JOIN products p ON p.id = v.product_id
      WHERE l.tenant_id = o.tenant_id AND l.is_active AND l.fulfills_online
        AND ((o.fulfillment_type = 'shipping' AND l.ships_orders)
          OR (o.fulfillment_type = 'local_delivery' AND l.local_delivery))
      ORDER BY (p.track_inventory IS NOT TRUE OR coalesce(il.available, 0) >= it.quantity) DESC,
               CASE WHEN use_closest AND lat IS NOT NULL AND l.latitude IS NOT NULL
                    THEN (l.latitude - lat)^2 + (l.longitude - lng)^2 END NULLS LAST,
               l.routing_priority, l.created_at
      LIMIT 1;
    END IF;
    IF v_line_loc IS NULL THEN
      RAISE EXCEPTION 'No hay sedes que despachen % para el pedido %', o.fulfillment_type, o.number;
    END IF;

    v_fo := NULL;
    SELECT id INTO v_fo FROM fulfillment_orders
     WHERE order_id = p_order AND assigned_location_id = v_line_loc AND status <> 'cancelled';
    IF v_fo IS NULL THEN
      INSERT INTO fulfillment_orders (tenant_id, order_id, assigned_location_id, delivery_method,
                                      status, hold_reason, routed_by)
      VALUES (o.tenant_id, p_order, v_line_loc, o.fulfillment_type,
              CASE WHEN v_hold IS NULL THEN 'open' ELSE 'on_hold' END, v_hold, 'rules')
      RETURNING id INTO v_fo;
      n_fo := n_fo + 1;
    END IF;
    INSERT INTO fulfillment_order_lines (tenant_id, fulfillment_order_id, order_item_id, variant_id, quantity)
    VALUES (o.tenant_id, v_fo, it.id, it.variant_id, it.quantity);
  END LOOP;

  FOR it IN SELECT id FROM fulfillment_orders WHERE order_id = p_order AND status <> 'cancelled' LOOP
    PERFORM fn_commit_fulfillment_order(it.id, v_expires);
  END LOOP;

  -- Sin stock en ninguna sede y no se permite sobreventa -> en espera
  IF NOT ts.allow_sales_without_stock THEN
    UPDATE fulfillment_orders fo SET status = 'on_hold', hold_reason = 'insufficient_stock'
     WHERE fo.order_id = p_order AND EXISTS (
       SELECT 1 FROM inventory_levels il JOIN inventory_commitments c
         ON c.variant_id = il.variant_id AND c.location_id = il.location_id
       WHERE c.order_id = p_order AND il.location_id = fo.assigned_location_id AND il.available < 0);
  END IF;
  RETURN n_fo;
END $$;

-- DESPACHO: entrega en mostrador, retiro del cliente o envío con guía.
-- Aquí (no al vender) baja el on_hand y se libera el compromiso.
CREATE OR REPLACE FUNCTION fn_fulfill(p_fo uuid, p_carrier varchar DEFAULT NULL,
                                      p_tracking varchar DEFAULT NULL, p_actor uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE fo fulfillment_orders%ROWTYPE; f_id uuid; ln record;
BEGIN
  SELECT * INTO fo FROM fulfillment_orders WHERE id = p_fo FOR UPDATE;
  IF fo.status IN ('fulfilled','cancelled') THEN RAISE EXCEPTION 'La orden de despacho ya está %', fo.status; END IF;
  IF fo.status = 'on_hold' THEN RAISE EXCEPTION 'En espera (%): no se puede despachar', fo.hold_reason; END IF;

  INSERT INTO fulfillments (tenant_id, fulfillment_order_id, location_id, carrier, tracking_number, created_by)
  VALUES (fo.tenant_id, fo.id, fo.assigned_location_id, p_carrier, p_tracking, p_actor)
  RETURNING id INTO f_id;

  FOR ln IN SELECT fol.*, p.track_inventory, oi.order_id
            FROM fulfillment_order_lines fol
            JOIN order_items oi ON oi.id = fol.order_item_id
            LEFT JOIN product_variants v ON v.id = fol.variant_id
            LEFT JOIN products p ON p.id = v.product_id
            WHERE fol.fulfillment_order_id = fo.id AND fol.quantity > fol.fulfilled_quantity LOOP
    INSERT INTO fulfillment_lines (tenant_id, fulfillment_id, fulfillment_order_line_id, quantity)
    VALUES (fo.tenant_id, f_id, ln.id, ln.quantity - ln.fulfilled_quantity);
    UPDATE fulfillment_order_lines SET fulfilled_quantity = quantity WHERE id = ln.id;
    IF ln.track_inventory THEN
      INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                       reference_type, reference_id, created_by)
      VALUES (fo.tenant_id, ln.variant_id, fo.assigned_location_id, 'sale',
              -(ln.quantity - ln.fulfilled_quantity), 'order', ln.order_id, p_actor);
      UPDATE inventory_commitments SET status = 'fulfilled'
       WHERE fulfillment_order_line_id = ln.id AND status = 'active';
    END IF;
  END LOOP;

  UPDATE fulfillment_orders SET status = 'fulfilled', fulfilled_at = now() WHERE id = fo.id;
  PERFORM fn_refresh_order_fulfillment(fo.order_id);
  RETURN f_id;
END $$;

-- TRASLADOS: salida del origen (on_hand -) y entrada al destino (on_hand +).
-- Al recibir un traslado hecho para un retiro, la orden de despacho se libera.
CREATE OR REPLACE FUNCTION fn_ship_transfer(p_transfer uuid, p_actor uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t stock_transfers%ROWTYPE;
BEGIN
  SELECT * INTO t FROM stock_transfers WHERE id = p_transfer FOR UPDATE;
  IF t.status <> 'draft' THEN RAISE EXCEPTION 'El traslado % está %', t.number, t.status; END IF;
  INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                   reference_type, reference_id, created_by)
  SELECT t.tenant_id, l.variant_id, t.origin_id, 'transfer_out', -l.quantity, 'transfer', t.id, p_actor
  FROM stock_transfer_lines l WHERE l.transfer_id = t.id;
  UPDATE stock_transfers SET status = 'in_transit', shipped_at = now() WHERE id = t.id;
END $$;

CREATE OR REPLACE FUNCTION fn_receive_transfer(p_transfer uuid, p_actor uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t stock_transfers%ROWTYPE;
BEGIN
  SELECT * INTO t FROM stock_transfers WHERE id = p_transfer FOR UPDATE;
  IF t.status <> 'in_transit' THEN RAISE EXCEPTION 'El traslado % está %', t.number, t.status; END IF;
  INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                   reference_type, reference_id, created_by)
  SELECT t.tenant_id, l.variant_id, t.destination_id, 'transfer_in', l.quantity, 'transfer', t.id, p_actor
  FROM stock_transfer_lines l WHERE l.transfer_id = t.id;
  UPDATE stock_transfer_lines SET quantity_received = quantity WHERE transfer_id = t.id;
  UPDATE stock_transfers SET status = 'received', received_at = now() WHERE id = t.id;

  -- Liberar retiros que esperaban este stock (si ya alcanza)
  UPDATE fulfillment_orders fo
     SET status = CASE WHEN o.payment_status = 'paid' OR o.payment_due_at IS NOT NULL THEN 'open' ELSE 'on_hold' END,
         hold_reason = CASE WHEN o.payment_status = 'paid' OR o.payment_due_at IS NOT NULL THEN NULL
                            ELSE 'awaiting_payment' END
    FROM orders o
   WHERE o.id = fo.order_id AND fo.hold_reason = 'awaiting_transfer'
     AND fo.assigned_location_id = t.destination_id
     AND NOT EXISTS (SELECT 1 FROM fulfillment_order_lines fol
                     JOIN inventory_levels il ON il.variant_id = fol.variant_id
                                              AND il.location_id = fo.assigned_location_id
                     WHERE fol.fulfillment_order_id = fo.id AND il.available < 0);
END $$;

-- CONTEO: ajusta on_hand por la diferencia contado - esperado
CREATE OR REPLACE FUNCTION fn_apply_inventory_count(p_count uuid, p_actor uuid DEFAULT NULL) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE c inventory_counts%ROWTYPE; n int;
BEGIN
  SELECT * INTO c FROM inventory_counts WHERE id = p_count FOR UPDATE;
  IF c.status <> 'counting' THEN RAISE EXCEPTION 'El conteo ya está %', c.status; END IF;
  INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                   reference_type, reference_id, reason, created_by)
  SELECT c.tenant_id, l.variant_id, c.location_id, 'count', l.counted - l.expected,
         'inventory_count', c.id, 'Diferencia de conteo', p_actor
  FROM inventory_count_lines l
  WHERE l.count_id = c.id AND l.counted IS NOT NULL AND l.counted <> l.expected;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE inventory_counts SET status = 'applied', applied_at = now() WHERE id = c.id;
  RETURN n;
END $$;

-- DEVOLUCIÓN entre canales: reingresa stock en la sede donde se recibe
-- (dañado -> estado no vendible) y reembolsa según el método elegido.
CREATE OR REPLACE FUNCTION fn_process_return(p_return uuid, p_actor uuid DEFAULT NULL) RETURNS numeric
LANGUAGE plpgsql AS $$
DECLARE
  r returns%ROWTYPE; o orders%ROWTYPE; ln record; total numeric := 0;
  src payments%ROWTYPE; v_pm uuid; factor numeric;
BEGIN
  SELECT * INTO r FROM returns WHERE id = p_return FOR UPDATE;
  IF r.status <> 'open' THEN RAISE EXCEPTION 'La devolución % está %', r.number, r.status; END IF;
  SELECT * INTO o FROM orders WHERE id = r.order_id FOR UPDATE;

  FOR ln IN
    SELECT rl.*, oi.quantity AS sold, oi.line_total, oi.variant_id, p.track_inventory,
           (SELECT coalesce(sum(rl2.quantity), 0) FROM return_lines rl2 JOIN returns r2 ON r2.id = rl2.return_id
             WHERE rl2.order_item_id = rl.order_item_id AND r2.status = 'closed') AS already
    FROM return_lines rl
    JOIN order_items oi ON oi.id = rl.order_item_id
    LEFT JOIN product_variants v ON v.id = oi.variant_id
    LEFT JOIN products p ON p.id = v.product_id
    WHERE rl.return_id = r.id
  LOOP
    IF ln.quantity + ln.already > ln.sold THEN
      RAISE EXCEPTION 'Se intenta devolver más unidades de las vendidas en el pedido %', o.number;
    END IF;
    total := total + round(ln.line_total / ln.sold * ln.quantity, 4);
    IF ln.restock AND ln.track_inventory THEN
      INSERT INTO inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                       unavailable_reason, unavailable_delta,
                                       reference_type, reference_id, reason, created_by)
      VALUES (r.tenant_id, ln.variant_id, coalesce(ln.restock_location_id, r.received_at_location_id), 'return',
              ln.quantity,
              CASE WHEN ln.condition <> 'resellable' THEN ln.condition END,
              CASE WHEN ln.condition <> 'resellable' THEN ln.quantity ELSE 0 END,
              'return', r.id, ln.reason, p_actor);
    END IF;
  END LOOP;

  IF r.refund_method IN ('original','cash') AND total > 0 THEN
    -- Origen: el último pago confirmado del pedido (moneda y tasa de ese pago)
    SELECT * INTO src FROM payments WHERE order_id = o.id AND kind = 'payment' AND status = 'confirmed'
     ORDER BY created_at DESC LIMIT 1;
    IF src.id IS NULL THEN RAISE EXCEPTION 'El pedido % no tiene pagos que reembolsar', o.number; END IF;
    v_pm := src.payment_method_id;
    IF r.refund_method = 'cash' THEN
      SELECT id INTO v_pm FROM payment_methods
       WHERE tenant_id = o.tenant_id AND method_type = 'cash' AND currency = src.currency AND is_active LIMIT 1;
      IF v_pm IS NULL THEN RAISE EXCEPTION 'No hay método de efectivo en %', src.currency; END IF;
    END IF;
    factor := src.amount / src.amount_order_currency;     -- unidades de la moneda del pago por unidad del pedido
    INSERT INTO payments (tenant_id, order_id, payment_method_id, kind, currency, amount, exchange_rate,
                          amount_ves, amount_order_currency, status, verification_source, verified_by,
                          verified_at, return_id)
    VALUES (o.tenant_id, o.id, v_pm, 'refund', src.currency, round(total * factor, 4), src.exchange_rate,
            round(total * factor * src.exchange_rate, 2), total, 'confirmed', 'manual', p_actor, now(), r.id);
    PERFORM fn_refresh_order_payment(o.id);
  ELSIF r.refund_method IN ('store_credit','exchange') AND total > 0 THEN
    IF o.customer_id IS NULL THEN RAISE EXCEPTION 'Crédito en tienda requiere un cliente en el pedido %', o.number; END IF;
    INSERT INTO wallet_transactions (tenant_id, customer_id, amount, kind, order_id, description, created_by)
    VALUES (o.tenant_id, o.customer_id, total, 'refund', o.id,
            CASE WHEN r.refund_method = 'exchange' THEN 'Crédito por cambio ' ELSE 'Devolución ' END || r.number, p_actor);
  ELSIF r.refund_method = 'gift_card' THEN
    RAISE EXCEPTION 'Reembolso a tarjeta de regalo: emitir la tarjeta desde la app (el código no se genera en la base)';
  END IF;

  UPDATE returns SET status = 'closed', closed_at = now(), refund_amount = total WHERE id = r.id;
  RETURN total;
END $$;

-- Confirma atómicamente una intención con un crédito del banco y crea el pago.
-- Un crédito solo puede usarse una vez (bloqueo + UNIQUE en payments.bank_transaction_id).
CREATE OR REPLACE FUNCTION fn_confirm_payment_intent(p_intent uuid, p_tx uuid, p_actor uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  pi payment_intents%ROWTYPE; tx bank_transactions%ROWTYPE; o orders%ROWTYPE;
  pm payment_methods%ROWTYPE; ts tenant_settings%ROWTYPE;
  covered numeric; excess numeric; v_igtf numeric := 0; pay_id uuid;
BEGIN
  SELECT * INTO pi FROM payment_intents   WHERE id = p_intent FOR UPDATE;
  SELECT * INTO tx FROM bank_transactions WHERE id = p_tx     FOR UPDATE;
  IF pi.id IS NULL OR tx.id IS NULL THEN RAISE EXCEPTION 'Intención o movimiento inexistente'; END IF;
  IF tx.match_status NOT IN ('unmatched','ambiguous') THEN
    RAISE EXCEPTION 'El movimiento % ya fue usado (%)', tx.provider_tx_id, tx.match_status USING ERRCODE = 'unique_violation';
  END IF;
  IF pi.status NOT IN ('awaiting_payment','verifying','needs_review') THEN
    RAISE EXCEPTION 'La intención está en estado %', pi.status;
  END IF;
  IF tx.tenant_id <> pi.tenant_id OR tx.currency <> pi.currency OR tx.direction <> 'C' THEN
    RAISE EXCEPTION 'El movimiento no corresponde a esta intención';
  END IF;

  SELECT * INTO o  FROM orders          WHERE id = pi.order_id;
  SELECT * INTO pm FROM payment_methods WHERE id = pi.payment_method_id;
  SELECT * INTO ts FROM tenant_settings WHERE tenant_id = pi.tenant_id;

  covered := round(pi.amount_order_currency * tx.amount / pi.expected_amount, 4);
  excess  := greatest(covered - pi.amount_order_currency, 0);
  IF pm.igtf_applies AND ts.is_special_taxpayer AND pi.currency <> 'VES' THEN
    v_igtf := round(tx.amount * ts.igtf_rate / 100, 4);
  END IF;

  INSERT INTO payments (tenant_id, order_id, payment_method_id, payment_intent_id, bank_transaction_id,
                        currency, amount, exchange_rate, amount_ves, amount_order_currency,
                        igtf_rate, igtf_amount, igtf_amount_ves,
                        change_amount, change_currency, change_to_wallet,
                        reference, payer_bank_code, payer_phone, payer_document,
                        status, verification_source, verified_by, verified_at)
  VALUES (pi.tenant_id, pi.order_id, pi.payment_method_id, pi.id, tx.id,
          tx.currency, tx.amount, pi.exchange_rate, round(tx.amount * pi.exchange_rate, 2), covered,
          CASE WHEN v_igtf > 0 THEN ts.igtf_rate ELSE 0 END, v_igtf, round(v_igtf * pi.exchange_rate, 2),
          excess, CASE WHEN excess > 0 THEN o.currency END, excess > 0 AND o.customer_id IS NOT NULL,
          tx.reference, tx.payer_bank_code, tx.payer_phone, tx.payer_document,
          'confirmed', CASE WHEN p_actor IS NULL THEN 'bank_api' ELSE 'manual' END, p_actor, now())
  RETURNING id INTO pay_id;

  UPDATE bank_transactions SET match_status = 'matched', matched_payment_id = pay_id WHERE id = tx.id;

  UPDATE payment_intents
     SET status = CASE WHEN tx.amount >= pi.expected_amount - pi.tolerance THEN 'succeeded' ELSE 'underpaid' END,
         succeeded_at = now(),
         failure_reason = CASE WHEN excess > 0 AND o.customer_id IS NULL
                               THEN 'Sobrepago sin cliente asociado: devolver' END
   WHERE id = pi.id;

  -- Sobrepago -> saldo a favor del cliente (en vez de devolver centavos)
  IF excess > 0 AND o.customer_id IS NOT NULL THEN
    INSERT INTO wallet_transactions (tenant_id, customer_id, amount, kind, order_id, payment_id, description)
    VALUES (pi.tenant_id, o.customer_id, excess, 'change', o.id, pay_id, 'Excedente de pago verificado por banco');
  END IF;

  PERFORM fn_refresh_order_payment(pi.order_id);
  RETURN pay_id;
END $$;

-- Decide solo: confirma si hay un ganador claro, si no deja el crédito en revisión.
-- Lo llama el worker tras guardar cada crédito (webhook, consulta o estado de cuenta).
CREATE OR REPLACE FUNCTION fn_auto_match_bank_tx(p_tx uuid, p_min_score int DEFAULT 60, p_margin int DEFAULT 20)
RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE c1 record; c2 record;
BEGIN
  SELECT * INTO c1 FROM fn_bank_tx_candidates(p_tx) LIMIT 1;
  SELECT * INTO c2 FROM fn_bank_tx_candidates(p_tx) OFFSET 1 LIMIT 1;
  IF c1.intent_id IS NULL THEN
    RETURN 'unmatched';                                  -- queda en v_bank_unmatched_credits
  ELSIF c1.score >= p_min_score AND (c2.intent_id IS NULL OR c1.score - c2.score >= p_margin) THEN
    PERFORM fn_confirm_payment_intent(c1.intent_id, p_tx);
    RETURN 'matched';
  ELSE
    UPDATE bank_transactions SET match_status = 'ambiguous' WHERE id = p_tx;
    UPDATE payment_intents SET status = 'needs_review'
     WHERE id IN (SELECT intent_id FROM fn_bank_tx_candidates(p_tx) WHERE score >= p_min_score - p_margin);
    RETURN 'ambiguous';
  END IF;
END $$;

-- Job periódico: vence intenciones sin pago y libera el stock reservado
-- Devuelve cuántas reservas liberó.
CREATE OR REPLACE FUNCTION fn_expire_payment_intents(p_grace interval DEFAULT interval '0') RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int; orders_hit uuid[];
BEGIN
  UPDATE payment_intents SET status = 'expired'
   WHERE status IN ('awaiting_payment','verifying') AND expires_at + p_grace < now();

  -- Apartados provisionales vencidos de pedidos que siguen sin pagar
  WITH rel AS (
    UPDATE inventory_commitments c SET status = 'expired'
     WHERE c.status = 'active' AND c.expires_at + p_grace < now()
       AND NOT EXISTS (SELECT 1 FROM payment_intents pi WHERE pi.order_id = c.order_id
                       AND pi.status IN ('awaiting_payment','verifying','needs_review'))
       AND (SELECT payment_status FROM orders WHERE id = c.order_id) IN ('unpaid','partial')
    RETURNING order_id
  )
  SELECT array_agg(DISTINCT order_id), count(*) INTO orders_hit, n FROM rel;

  UPDATE fulfillment_orders SET status = 'on_hold', hold_reason = 'payment_expired'
   WHERE order_id = ANY (coalesce(orders_hit, '{}')) AND status NOT IN ('fulfilled','cancelled');
  RETURN n;
END $$;

-- Alta de un comercio: canales, reglas de enrutamiento y configuración por defecto.
-- Idempotente: se puede llamar de nuevo sin duplicar.
CREATE OR REPLACE FUNCTION fn_bootstrap_tenant(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tenant_settings (tenant_id) VALUES (p_tenant) ON CONFLICT DO NOTHING;
  INSERT INTO fiscal_settings (tenant_id) VALUES (p_tenant) ON CONFLICT DO NOTHING;
  INSERT INTO storefront_settings (tenant_id) VALUES (p_tenant) ON CONFLICT DO NOTHING;
  INSERT INTO sales_channels (tenant_id, code, name) VALUES
    (p_tenant, 'online_store', 'Tienda online'), (p_tenant, 'pos', 'Punto de venta'),
    (p_tenant, 'whatsapp', 'WhatsApp'), (p_tenant, 'b2b', 'Mayoristas (B2B)')
  ON CONFLICT (tenant_id, code) DO NOTHING;
  INSERT INTO order_routing_rules (tenant_id, priority, rule) VALUES
    (p_tenant, 1, 'minimize_splits'), (p_tenant, 2, 'closest_location'), (p_tenant, 3, 'location_priority')
  ON CONFLICT (tenant_id, priority) DO NOTHING;
END $$;

-- =====================================================================
-- 13. VISTAS
-- =====================================================================

-- Lo que ve cada canal: productos publicados, precio en referencia y en Bs, y stock
-- vendible (online: suma de sedes que despachan; POS: se consulta por sede en v_inventory)
CREATE OR REPLACE VIEW v_channel_catalog
WITH (security_invoker = true) AS
SELECT v.tenant_id, sc.code AS channel, p.id AS product_id, v.id AS variant_id, p.slug, p.name,
       v.name AS variant_name, v.sku, ts.pricing_currency, v.price,
       r.rate AS exchange_rate,
       round(v.price * r.rate / ts.ves_rounding_step) * ts.ves_rounding_step AS price_ves,
       CASE WHEN NOT p.track_inventory THEN NULL                      -- NULL = sin control de stock
            ELSE coalesce(sum(il.available) FILTER (WHERE l.fulfills_online OR sc.code <> 'online_store'), 0)
       END AS available
FROM product_publications pp
JOIN sales_channels sc  ON sc.id = pp.channel_id AND sc.is_active
JOIN products p         ON p.id = pp.product_id AND p.deleted_at IS NULL AND p.status = 'active'
JOIN product_variants v ON v.product_id = p.id AND v.is_active
JOIN tenant_settings ts ON ts.tenant_id = v.tenant_id
CROSS JOIN LATERAL (SELECT fn_exchange_rate(v.tenant_id, ts.pricing_currency) AS rate) r
LEFT JOIN inventory_levels il ON il.variant_id = v.id
LEFT JOIN locations l ON l.id = il.location_id AND l.is_active
WHERE pp.published_at <= now()
GROUP BY v.tenant_id, sc.code, p.id, v.id, ts.pricing_currency, ts.ves_rounding_step, r.rate;

-- Inventario por sede con los estados de Shopify, incluido "incoming"
CREATE OR REPLACE VIEW v_inventory
WITH (security_invoker = true) AS
SELECT il.tenant_id, il.location_id, l.name AS location, il.variant_id, v.sku, p.name AS product,
       il.on_hand, il.available, il.committed,
       il.damaged + il.quality_control + il.safety_stock AS unavailable,
       coalesce(inc.qty, 0) AS incoming,
       il.min_qty, (il.min_qty IS NOT NULL AND il.available + coalesce(inc.qty, 0) < il.min_qty) AS needs_reorder
FROM inventory_levels il
JOIN locations l ON l.id = il.location_id
JOIN product_variants v ON v.id = il.variant_id
JOIN products p ON p.id = v.product_id
LEFT JOIN LATERAL (
  SELECT sum(q) AS qty FROM (
    SELECT pol.quantity_ordered - pol.quantity_received AS q
    FROM purchase_order_lines pol JOIN purchase_orders po ON po.id = pol.purchase_order_id
    WHERE po.status IN ('ordered','partial') AND po.destination_id = il.location_id
      AND pol.variant_id = il.variant_id
    UNION ALL
    SELECT stl.quantity - stl.quantity_received
    FROM stock_transfer_lines stl JOIN stock_transfers st ON st.id = stl.transfer_id
    WHERE st.status = 'in_transit' AND st.destination_id = il.location_id AND stl.variant_id = il.variant_id
  ) x) inc ON true;

-- Cuentas por cobrar B2B: lo pendiente descontando pagos y retenciones recibidas
CREATE OR REPLACE VIEW v_receivables
WITH (security_invoker = true) AS
SELECT o.tenant_id, o.id AS order_id, o.number, o.customer_id, c.name AS customer, o.currency,
       o.total, coalesce(pay.paid, 0) AS paid, coalesce(wh.withheld, 0) AS withheld,
       o.total - coalesce(pay.paid, 0) - coalesce(wh.withheld, 0) AS balance,
       o.payment_due_at, greatest(0, current_date - o.payment_due_at::date) AS days_overdue
FROM orders o
LEFT JOIN customers c ON c.id = o.customer_id
LEFT JOIN LATERAL (SELECT sum(CASE WHEN kind = 'payment' THEN amount_order_currency ELSE -amount_order_currency END) AS paid
                   FROM payments WHERE order_id = o.id AND status = 'confirmed') pay ON true
LEFT JOIN LATERAL (SELECT sum(w.amount_ves / NULLIF(fd.exchange_rate, 0)) AS withheld
                   FROM withholding_receipts w JOIN fiscal_documents fd ON fd.id = w.fiscal_document_id
                   WHERE fd.order_id = o.id) wh ON true
WHERE o.status <> 'cancelled' AND o.payment_due_at IS NOT NULL
  AND o.payment_status NOT IN ('paid','refunded');

-- Créditos del banco que ningún pedido reclamó (dinero recibido sin venta asociada)
CREATE OR REPLACE VIEW v_bank_unmatched_credits
WITH (security_invoker = true) AS
SELECT bt.tenant_id, bt.id, bt.booked_at, bt.amount, bt.currency, bt.reference,
       bt.payer_document, bt.payer_phone, bt.payer_bank_code, bt.match_status,
       now() - bt.booked_at AS age
FROM bank_transactions bt
WHERE bt.direction = 'C' AND bt.match_status IN ('unmatched','ambiguous');

-- Pagos confirmados sin respaldo bancario en métodos que deberían tenerlo
-- (lo que primero miraría un cruce SENIAT–banca)
CREATE OR REPLACE VIEW v_payments_without_bank_evidence
WITH (security_invoker = true) AS
SELECT p.tenant_id, p.id, p.order_id, p.created_at, p.amount, p.currency, p.reference,
       pm.name AS payment_method, p.verification_source
FROM payments p
JOIN payment_methods pm ON pm.id = p.payment_method_id
WHERE p.status = 'confirmed' AND p.kind = 'payment'
  AND pm.method_type IN ('pago_movil','c2p','bank_transfer')
  AND p.bank_transaction_id IS NULL;

-- Salud de cada conexión bancaria (últimas 24 h)
CREATE OR REPLACE VIEW v_bank_connection_health
WITH (security_invoker = true) AS
SELECT bc.tenant_id, bc.id, pp.name AS provider, bc.status, bc.last_success_at, bc.consecutive_failures,
       count(c.*) AS calls_24h,
       count(c.*) FILTER (WHERE c.outcome IN ('error','timeout')) AS failures_24h,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY c.duration_ms) AS p95_ms
FROM bank_connections bc
JOIN payment_providers pp ON pp.id = bc.provider_id
LEFT JOIN bank_api_calls c ON c.bank_connection_id = bc.id AND c.created_at > now() - interval '24 hours'
GROUP BY bc.tenant_id, bc.id, pp.name, bc.status, bc.last_success_at, bc.consecutive_failures;

-- Libro de ventas (base para la declaración de IVA)
CREATE OR REPLACE VIEW v_sales_book
WITH (security_invoker = true) AS
SELECT fd.tenant_id, fd.issued_at::date AS fecha, fd.document_type, fd.series,
       fd.document_number, fd.control_number,
       fd.customer_doc_type || '-' || fd.customer_doc_number AS rif_cliente,
       fd.customer_name, fd.total_ves, fd.exempt_amount_ves, fd.tax_base_ves,
       fd.iva_amount_ves, fd.igtf_amount_ves, fd.exchange_rate, fd.status
FROM fiscal_documents fd
WHERE fd.status IN ('issued','voided');

-- =====================================================================
-- 14. ROW LEVEL SECURITY (aislamiento entre comercios)
--   La app abre la transacción con:  SET LOCAL app.tenant_id = '<uuid>';
--   y se conecta con un rol SIN BYPASSRLS y que NO sea dueño de las tablas.
-- =====================================================================
DO $$
DECLARE t text; nullable boolean;
BEGIN
  FOR t, nullable IN
    SELECT c.table_name, c.is_nullable = 'YES'
    FROM information_schema.columns c
    JOIN information_schema.tables tb USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id'
      AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    -- Solo estas tablas tienen filas globales legítimas (catálogos de sistema).
    -- En el resto (audit_logs, page_views, bank_webhook_events...) una fila sin
    -- tenant es de la plataforma y NO debe verla ningún comercio.
    IF nullable AND t IN ('roles','tax_rates','exchange_rates','builder_components','reports') THEN
      -- Filas globales (tenant_id NULL) visibles para todos, escritura solo propia
      EXECUTE format($p$CREATE POLICY p_tenant_read ON %I FOR SELECT
                       USING (tenant_id IS NULL OR tenant_id = fn_current_tenant())$p$, t);
      EXECUTE format($p$CREATE POLICY p_tenant_write ON %I FOR ALL
                       USING (tenant_id = fn_current_tenant())
                       WITH CHECK (tenant_id = fn_current_tenant())$p$, t);
    ELSE
      EXECUTE format($p$CREATE POLICY p_tenant ON %I FOR ALL
                       USING (tenant_id = fn_current_tenant())
                       WITH CHECK (tenant_id = fn_current_tenant())$p$, t);
    END IF;
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY p_tenant_self ON tenants FOR ALL
  USING (id = fn_current_tenant()) WITH CHECK (id = fn_current_tenant());

-- Tablas hijas sin tenant_id: se protegen a través del padre
ALTER TABLE report_queries   ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_variables ENABLE ROW LEVEL SECURITY;
CREATE POLICY p_rq ON report_queries   USING (EXISTS (SELECT 1 FROM reports r WHERE r.id = report_id));
CREATE POLICY p_rv ON report_variables USING (EXISTS (SELECT 1 FROM reports r WHERE r.id = report_id));
