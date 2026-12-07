# Base de datos — SQL Server (T-SQL)

Port a **SQL Server 2019+** del plan `implementation/` (PostgreSQL 16, 110 tablas). Es la base de la plataforma
unificada: POS + tienda online multi-sede + cobro verificado por API bancaria + facturación SENIAT + suscripciones.
`implementation/` queda **intacto** como especificación; aquí está la versión ejecutable para SQL Server.

BD por defecto: `COMMERCE_POS`.

## Puesta en marcha

```powershell
./database/apply.ps1 -Rebuild -AppLogins -Tests   # borra y recrea COMMERCE_POS, crea logins y corre 99 pruebas
./database/apply.ps1                              # sobre una BD existente: re-aplica lo idempotente (omite 01_schema.sql)
./database/apply.ps1 -Regenerate -Rebuild         # tras cambiar implementation/01_schema.sql, regenera 01/03_gen/05 y recrea
```

Credenciales: parámetros `-Server -User -Password`, o `DB_SERVER/DB_USER/DB_PASS`, o `backend/.env`. `-AppLogins`
crea `commerce_app` y `commerce_platform` y guarda sus claves en `backend/commerce/.env` (ignorado por git).

## Orden y contenido

| Archivo | Qué es | Cómo se obtiene |
|---|---|---|
| `00_create_database.sql` | BD con collation `Latin1_General_100_CI_AS_SC` (reemplaza a `citext`), `READ_COMMITTED_SNAPSHOT`, `RECURSIVE_TRIGGERS OFF` | a mano |
| `01_schema.sql` | 111 tablas (110 del plan + `custom_blocks`, definida en `EXTRA_DDL` del generador), índices, FKs y CHECK | **generado** (`tools/pg2tsql.py`) |
| `02_functions.sql` | `fn_exchange_rate`, `fn_digits`, `fn_bank_tx_candidates` | a mano |
| `03_triggers_gen.sql` | `updated_at` automático | **generado** |
| `03_triggers.sql` | kardex→saldo, compromisos, monedero, tarjetas de regalo, correlativo de pedidos, outbox de eventos | a mano |
| `04_procs.sql` | 14 procedimientos `usp_*` (enrutamiento, despacho, traslados, conteos, devoluciones, conciliación bancaria…) | a mano |
| `04b_views.sql` | 7 vistas (`v_channel_catalog`, `v_inventory`, `v_receivables`, `v_sales_book`…) | a mano |
| `06_seed.sql` | monedas, 26 bancos, proveedores de API, IVA, roles, planes, componentes del builder, tasas BCV | a mano (idempotente) |
| `05_rls.sql` | política de seguridad por fila para las 100+ tablas con `tenant_id` | **generado** |
| `07_app_roles.sql` | roles `app_tenant` / `app_platform` y sus usuarios | a mano |
| `tests/` | `00_setup` + `01_fixture` + `10/20/30` (operaciones, banco, omnicanal) + `99_report` | a mano |

No edite los archivos **generados**: cambie `implementation/01_schema.sql` (o las listas `EXTRA_*` / `*_OVERRIDES`
de `tools/pg2tsql.py`) y regenere.

## Equivalencias PostgreSQL → SQL Server

| PostgreSQL | SQL Server |
|---|---|
| `uuid DEFAULT gen_random_uuid()` | `uniqueidentifier DEFAULT NEWSEQUENTIALID()` (PK clustered, sin fragmentación) |
| `timestamptz` / `now()` | `datetimeoffset(3)` / `SYSDATETIMEOFFSET()` |
| `jsonb`, `text[]` | `nvarchar(max)` + `CHECK (ISJSON(col)=1)`; los arreglos son JSON (`'[]'`), se leen con `OPENJSON` |
| `citext` | `nvarchar(320)` con collation case-insensitive |
| `UNIQUE (a,b)` con columnas NULL | índice único **filtrado** `WHERE a IS NOT NULL AND b IS NOT NULL` (en PG los NULL no chocan) |
| `UNIQUE NULLS NOT DISTINCT` | índice único normal (SQL Server trata NULL = NULL) |
| índices parciales | índices filtrados; `NOT IN (..)` se reescribe como `<> AND <>` |
| `gin(tsvector)`, `gin_trgm_ops`, `brin` | omitidos; búsqueda por nombre con índice B-tree (agregar Full-Text si hace falta) |
| `GENERATED ALWAYS AS (...) STORED` | columna calculada `PERSISTED` (`inventory_levels.available`) |
| `CHECK (cap <@ ARRAY[...])`, regex del RIF | funciones `dbo.fn_json_subset`, `dbo.fn_valid_rif` |
| `BEFORE INSERT/UPDATE` | no existe: se estampa en un trigger `AFTER` (correlativo de `orders.number`, `updated_at`) |
| `FOR UPDATE` | `WITH (UPDLOCK, ROWLOCK)` |
| `INSERT … ON CONFLICT` | `UPDATE` + `INSERT … WHERE NOT EXISTS` con `UPDLOCK, HOLDLOCK` (no se usa `MERGE`) |
| `RAISE EXCEPTION` | `THROW 500xx` — 50001 no existe · 50002 estado inválido · 50003 regla de negocio · 50010 crédito bancario ya usado |
| funciones que devuelven valores | procedimientos con parámetro `OUTPUT` |
| `RLS` + `SET LOCAL app.tenant_id` | `SECURITY POLICY` + `sp_set_session_context N'tenant_id', '<uuid>'` |
| `security_invoker` en vistas | las vistas ya respetan RLS de las tablas base |

### Cosas que difieren del plan original (y por qué)

1. **`ON DELETE CASCADE` hacia `tenants` es `NO ACTION`.** SQL Server rechaza ciclos y rutas de cascada múltiples; con
   cascada desde `tenants` hacia 100+ tablas sería imposible. Un comercio se da de baja con `status='cancelled'`.
   Además el conversor valida el grafo y degrada 3 FKs: `product_media.variant_id`, `fulfillment_order_lines.order_item_id`,
   `inventory_commitments.fulfillment_order_line_id` (borrar el padre exige borrar antes esos hijos).
2. **`orders.number` tiene `DEFAULT 0`** = "asignar": el trigger `trg_orders_after` toma el correlativo por comercio sin
   huecos. El índice único `(tenant_id, number)` es filtrado `number > 0`.
3. **Extensiones** (solo columnas/índices, nada se quitó): `tenant_domains` gana `status, cf_id, cf_ssl_status,
   ownership_txt_*, failed_checks, last_error, last_checked_at, notified_status` (Cloudflare for SaaS, misma máquina de
   estados que `backend/utils/customDomains.js`); `orders.client_ref` (idempotencia de ventas del POS offline).
4. **`products.search_vector`** (tsvector) no existe; `ix_products_name` (B-tree) sustituye al índice trigram.
5. **Un solo `usp_*` por función `fn_*` que escribía datos.** Las que solo leen siguen siendo funciones (`fn_exchange_rate`,
   `fn_bank_tx_candidates`, `fn_digits`). `fn_exchange_rate` exige el tercer parámetro (`SYSDATETIMEOFFSET()`).
6. Los `INSERT … OUTPUT INTO` reemplazan a `GET DIAGNOSTICS ROW_COUNT` (los triggers alteran `@@ROWCOUNT`).

## Aislamiento entre comercios (RLS)

La API **no** debe conectarse como `sa`/`db_owner` (esos roles ven todo). Usa dos logins:

* `commerce_app` (rol `app_tenant`): sesiones de un comercio. Al tomar la conexión:
  `EXEC sp_set_session_context N'tenant_id', @tenant, @read_only = 0;`
* `commerce_platform` (rol `app_platform` ∈ `rls_bypass`): registro de comercios, resolución dominio→comercio, crons.

Sin `tenant_id` en la sesión un usuario `app_tenant` no ve ninguna fila. Las filas globales (`tenant_id NULL`) de
`roles`, `tax_rates`, `exchange_rates`, `builder_components` y `reports` son visibles para todos pero solo las escribe la
plataforma. **SCHEMABINDING:** la política impide `ALTER` de las tablas protegidas; `apply.ps1` la elimina y recrea.

## Pruebas

`tests/` son T-SQL con aserciones (`tst.assert*`); `99_report.sql` falla (código de salida ≠ 0) si algo no pasa.
Cubren lo mismo que los `test_*.sql` de PostgreSQL: RLS con usuario sin privilegios, precios en Bs con tasa BCV y
personalizada, pago mixto con IGTF, referencias duplicadas, enrutamiento (sede única / división / retiro con traslado /
delivery), devoluciones cruzadas, conteos, órdenes de compra, B2B con retención, tarjetas de regalo, outbox, y el flujo
de conciliación bancaria (puntaje, margen, sobrepago, pago menor, empate, vencimiento).

## Pendiente

* Particionado mensual de `audit_logs`/`page_views` y búsqueda de texto completo.
* Jobs: `usp_expire_payment_intents` cada minuto y la publicación de `event_outbox` (los llama la API/workers).
