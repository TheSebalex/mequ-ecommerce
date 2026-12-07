# Lo que falta respecto al plan original

Comparación entre `implementation/` (plan PostgreSQL de 110 tablas) y lo construido hoy (SQL Server + API + 6 apps).
Fecha del corte: 2026-10-23. «Hecho» = existe y tiene pruebas automáticas; «Parcial» = existe pero incompleto;
«Falta» = no existe. Lo marcado **(sin probar en pantalla)** se compila y pasa pruebas de servidor, pero nadie lo vio
funcionando en un navegador o dispositivo.

## 1. Base de datos

| Elemento del plan | Estado | Nota |
|---|---|---|
| 110 tablas, índices, FKs, CHECK | Hecho | Generado desde el plan (`database/tools/pg2tsql.py`). Hoy son 111: se agregó `custom_blocks`. |
| 14 funciones de negocio (`fn_*`) | Hecho | Portadas a procedimientos `usp_*`. Probadas con 99 aserciones. |
| RLS por comercio | Hecho | `SESSION_CONTEXT('tenant_id')` + dos logins de aplicación. |
| `02_seed.sql` | Hecho | `06_seed.sql`: monedas, bancos, proveedores, IVA, roles, planes, tasas, componentes. |
| `03_migrate_from_catalog.sql` (migración del catálogo MSSQL viejo) | **Falta** | No se portó. El proyecto anterior vive en otro repo; si se quiere importar comercios existentes hay que reescribirlo para SQL Server. |
| `tests/verify_migration.sql`, `legacy_stub.sql` | **Falta** | Dependen de la migración anterior. |
| Particionado de `audit_logs` por mes | **Falta** | El plan lo anota «cuando crezca». |
| Diagrama `04_sqldesigner_unificado.xml` | **Falta** | Sigue siendo el de PostgreSQL; `gen_sqldesigner_xml.py` no se adaptó. |
| Funciones del plan sin pruebas propias | Parcial | Las pruebas cubren las rutas principales; faltan casos límite de conteos, retenciones y tarjetas de regalo desde la API. |

## 2. Tablas del plan sin ninguna pantalla ni endpoint

Existen en la base pero la API no las lee ni las escribe:

- **Compras y proveedores:** `suppliers`, `purchase_receipts`, `purchase_receipt_lines` (las órdenes de compra y sus líneas sí se usan en procedimientos, pero no hay pantalla).
- **Comercial:** `sales_zones`, `sales_agents`, `sales_commissions`, `delivery_zones`, `customer_addresses`.
- **Precios y promociones:** `price_lists`, `price_list_items`, `promotion_targets` (las promociones automáticas se leen en bloques; no hay pantalla para crearlas ni cupones en el checkout).
- **Catálogo:** `brands`, `modifier_groups`, `modifier_options`, `product_modifier_groups`, `order_item_modifiers`, `navigation_menus`.
- **Restaurante:** `dining_tables`, `order_note_presets` (mesas y comentarios predefinidos).
- **Carritos:** `carts`, `cart_items` (el carrito de la tienda vive en el navegador; no hay carritos abandonados ni carritos guardados del POS).
- **Cobros bancarios:** `tenant_bank_accounts`, `bank_webhook_events`, `banks` y `currencies` (solo sembradas).
- **Fiscal:** `fiscal_provider_logs`.
- **Integraciones:** `api_clients`, `webhook_subscriptions`, `webhook_deliveries`.
- **Reportes:** `reports`, `report_queries`, `report_variables`, `report_access`.
- **Analítica y SEO:** `page_views`, `product_views`, `data_sources`, `builder_components` (solo sembrada; el editor usa su catálogo de bloques propio).
- **Auditoría y avisos:** `audit_logs`, `subscription_reminders`.

## 3. Procesos que el plan da por hechos y no existen

1. **Conciliación bancaria automática.** Falta el *worker* que reciba créditos del banco y llame a `usp_auto_match_bank_tx`, y los adaptadores por banco (Pago Móvil / C2P). Hoy los cobros se confirman a mano con la referencia.
2. **Vencimiento de intenciones de cobro por minuto.** `usp_expire_payment_intents` existe, pero ningún cron lo llama.
3. **Publicación del `event_outbox`.** Se llena por triggers; nadie lo consume (sin webhooks ni integración con ERP).
4. **Facturación SENIAT.** El documento fiscal se crea en estado `pending`; falta el adaptador de la imprenta digital, su bitácora y la reimpresión.
5. **Retenciones recibidas** (comprobantes de Contribuyentes Especiales): base lista, sin pantalla ni flujo.
6. **Recordatorios de suscripción** por correo y **pasarela de pago de planes** (hoy el comercio reporta el pago y un administrador lo aprueba).
7. **Alta de comercio nuevo (`fn_bootstrap_tenant`)** funciona, pero no hay forma de que un administrador de plataforma entre sin pertenecer a un comercio.

## 4. Aplicaciones

| App | Estado | Falta |
|---|---|---|
| Panel web (`admin-web`) | Parcial **(sin probar en pantalla, salvo registro, tour y flujos de la primera entrega)** | Pantallas para: compras y proveedores, listas de precio, promociones y cupones, zonas de delivery y vendedores, comisiones, devoluciones desde el panel, conteos de inventario (existe el API, no la pantalla), reportes, mesas, usuarios con permisos finos, auditoría, integraciones/webhooks, cuentas bancarias del comercio. Biblioteca de imágenes ya subidas en el editor. |
| Editor de páginas | Parcial | Botón «Convertir a código» (bloque → HTML editable). Barra superior personalizable sin carrito. Plantillas de partida para los bloques estructurales. Menús de navegación (`navigation_menus`). Versiones: ver historial y restaurar desde la pantalla (el API lo permite). |
| Bloques propios | Parcial **(diseñador visual probado en navegador con API simulada; el estudio completo contra la API real, no)** | El diseño se arma con un diseñador visual (arrastrar secciones, columnas, textos, botones, imágenes, «repetir por cada…» y «mostrar si…»); queda el modo código. Falta: importar HTML escrito a mano al diseñador, FAQ/pie/íconos como elementos, mover elementos con teclado. Previsualizar por dispositivo dentro del estudio, duplicar bloques, exportar/importar, más modelos de datos (reseñas, descuentos por lista de precio). |
| POS escritorio (`pos-desktop`, Electron) | Parcial | Flujo de venta verificado. Falta: impresión térmica y cajón de dinero, modo sin conexión completo (cola con sincronización), devoluciones y mesas, lector de código de barras dedicado, instalador firmado y actualizaciones automáticas. |
| POS teléfono (`pos-mobile`, Expo) | Parcial **(sin ejecutar en dispositivo)** | Solo se comprobó sintaxis. Falta: impresora térmica Bluetooth (hoy `expo-print`), cámara para código de barras, cola sin conexión, compilaciones (EAS) y publicación. |
| Admin teléfono (`admin-mobile`, Expo) | Parcial **(sin ejecutar en dispositivo)** | Igual que el anterior; notificaciones push de pedidos y pagos por verificar. |
| Tienda pública (Next.js) | Parcial | Páginas de producto, carrito, checkout y seguimiento funcionan. Falta: cuentas de cliente, cupones, carritos abandonados, buscador con filtros, sitemap/SEO por producto verificado en producción, caché y CDN, rendimiento medido. |

## 5. Plataforma, seguridad y operación

- **Dominios personalizados:** la máquina de estados y Cloudflare for SaaS están implementados; falta probarlos con credenciales reales de Cloudflare (hoy se prueba con autoverificación de desarrollo).
- **Correo:** `mail.js` existe; falta configurar un proveedor real (SMTP/API) y plantillas de correo con la marca de cada comercio.
- **Almacenamiento de imágenes:** local en `backend/public`; falta objeto/CDN (S3/Cloudflare R2) y redimensionado bajo demanda.
- **Despliegue:** no hay Dockerfile, CI, variables de entorno de producción documentadas ni respaldos automáticos de la base. El proyecto no está bajo git.
- **Seguridad pendiente:** revisión externa del saneador de código del comerciante (HTML/CSS), límites de uso por plan en el servidor (hoy se muestran, no todos se hacen cumplir), rotación de secretos, auditoría registrada en `audit_logs`.
- **Calidad:** no hay pruebas de interfaz (navegador) ni pruebas de carga. Las pruebas actuales son: 99 aserciones SQL, 34 en bloques, 14 en el POS, 14 de API contra SQL Server real y 4 de seguridad de render.

## 6. Orden sugerido

1. Probar en navegador todo el panel y el editor (nada de la última entrega se vio en pantalla).
2. Cron de `usp_expire_payment_intents` y *worker* de conciliación bancaria (valor directo para el cobro).
3. Facturación SENIAT con la imprenta digital.
4. Pantallas de compras/proveedores, promociones/cupones y devoluciones.
5. POS: impresión térmica y modo sin conexión; ejecutar las apps Expo en dispositivo.
6. Correo real, almacenamiento de imágenes y despliegue (Docker + CI + respaldos).
7. Migración desde el catálogo anterior, solo si se necesita importar comercios existentes.
