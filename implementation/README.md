# Plataforma de comercio unificado para Venezuela (PostgreSQL 16+)

Producto aparte del catálogo digital: POS + tienda online al estilo Shopify,
multi-sede, cobros verificados por API bancaria y facturación SENIAT.

Orden de ejecución:
1. `01_schema.sql`   esquema (110 tablas, triggers, funciones, vistas, RLS)
2. `02_seed.sql`     datos globales (monedas, bancos, proveedores de API, IVA, roles, planes de ejemplo, tasas BCV)
3. Copiar las tablas del catálogo MSSQL al schema `legacy` (pgloader o CSV + COPY)
4. Importar comercios (en la misma sesión de psql):
   `SET migration.legacy_user_ids = '12,57';` (vacío = todos los pendientes)
   `SET migration.platform_domain = 'tudominio.com';`
   `\i 03_migrate_from_catalog.sql`  — re-ejecutable, salta los ya importados
5. `tests/verify_migration.sql` para revisar el resultado

Pruebas locales: `tests/legacy_stub.sql` crea un `legacy` ficticio; `tests/test_operations.sql`
prueba RLS, precios en Bs, pago mixto con IGTF, referencias duplicadas, reservas y correlativos.
`tests/test_bank_flow.sql` (después de la anterior) prueba el cobro verificado por API bancaria:
conciliación por puntaje, crédito no reutilizable, sobrepago, pago menor, empate, vencimiento y RLS.

Omnicanal: `tests/test_omnichannel.sql` (después de las anteriores) arma depósito + 2 tiendas y prueba
enrutamiento, división de pedidos, retiro con traslado, delivery, POS, devolución en otra sede,
conteo, orden de compra, B2B a crédito con retención, tarjeta de regalo y eventos.

Flujo de un pedido: `fn_route_order(pedido)` -> (pago) -> `fn_fulfill(orden_de_despacho)`.
Traslados: `fn_ship_transfer` / `fn_receive_transfer`. Devoluciones: `fn_process_return`.
Alta de comercio nuevo: `SELECT fn_bootstrap_tenant(<tenant_id>)`.

Cobro bancario: el worker guarda cada crédito en `bank_transactions` y llama
`SELECT fn_auto_match_bank_tx(<id>)`; un job llama `fn_expire_payment_intents()` cada minuto.

`04_sqldesigner_unificado.xml` se abre en https://sql.toad.cz (Save/Load → Load XML).
`tools/gen_sqldesigner_xml.py <db> 01_schema.sql salida.xml` lo regenera tras cambiar el esquema.

La app debe conectarse con un rol sin BYPASSRLS que no sea dueño de las tablas y abrir cada
transacción con `SET LOCAL app.tenant_id = '<uuid del comercio>'`.
