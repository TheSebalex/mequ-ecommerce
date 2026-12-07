# Comercio unificado para Venezuela (POS + tienda online + facturación)

Plataforma SaaS multi-comercio: **app de teléfono para facturar → app de escritorio para facturar → panel web
administrativo → app de teléfono administrativa → tienda online (SSR) con editor visual Craft.js**, con
suscripciones y dominios personalizados. Base de datos **SQL Server**.

## Mapa

| Carpeta | Qué es | Estado |
|---|---|---|
| `implementation/` | Plan original (PostgreSQL, 110 tablas). **Especificación; no se toca.** | — |
| `database/` | Port a SQL Server: esquema generado, triggers, 14 procedimientos, vistas, RLS, semillas, 99 pruebas | ✅ probado |
| `backend/` | API (Express) con la v2 en `/v2` (`backend/commerce/`): auth, recorrido obligatorio, catálogo, inventario, pedidos, POS, tienda, suscripciones, dominios | ✅ 13 pruebas de integración |
| `packages/pos-core/` | Cálculo de totales, IVA, IGTF, cobro mixto, vuelto, cola offline (lo usan API + POS) | ✅ 14 pruebas |
| `packages/storefront-blocks/` | Bloques React + 4 plantillas + renderizador SSR + validación del árbol Craft.js | ✅ 10 pruebas |
| `admin-web/` | Panel web (Vite + React + PrimeReact + Tailwind, misma línea visual del panel del menú) | ✅ verificado en navegador |
| `storefront/` | Tienda pública (Next.js SSR + Tailwind), resuelve el comercio por dominio | ✅ verificado (SSR real) |
| `pos-desktop/` | POS de escritorio (Electron + React) | ✅ flujo de venta verificado; empaquetado `.exe` sin probar |
| `pos-mobile/` | POS de teléfono (Expo) | ⚠️ escrito y analizado, **no ejecutado** |
| `admin-mobile/` | App administrativa de teléfono (Expo) | ⚠️ escrito y analizado, **no ejecutado** |

## Arranque en desarrollo

```powershell
./database/apply.ps1 -Rebuild -AppLogins -Tests     # BD COMMERCE_POS + logins + 99 pruebas
cd backend; npm install; npm run dev                  # API (puerto 3000; /v2/...)
cd backend; npm run seed                            # datos de prueba (con la API corriendo): 2 comercios, usuarios, ventas
cd admin-web; npm install; npm run dev              # http://localhost:5180
cd storefront; npm install; npm run dev             # http://localhost:3100  (?tenant=<slug> o <slug>.localhost:3100)
cd pos-desktop; npm install; npm run dev            # Electron
cd pos-mobile / admin-mobile; npm install; npx expo start
```
`start_commerce.bat` levanta API + panel + tienda juntos. Pruebas: `npm test` en `backend` (usa la BD
`COMMERCE_POS_TEST`: `./database/apply.ps1 -Database COMMERCE_POS_TEST -Rebuild -AppLogins`).

## Cómo encaja

* **Recorrido obligatorio**: al registrarse (cuenta → negocio → plan) el comercio queda en `/bienvenida`: negocio,
  moneda/tasa, sede, **plantilla (4 base)**, primer producto, formas de pago y un **tour guiado que no se puede cerrar**.
  Mientras falte un paso, la API responde `403 ONBOARDING_REQUIRED` a todo lo demás (también a los POS).
* **Multi-comercio con RLS**: la API usa dos logins (`commerce_app` sin privilegios + `commerce_platform` con bypass).
  Cada conexión de comercio fija `sp_set_session_context('tenant_id')`. Ver `database/README.md`.
* **Tienda**: el editor guarda el árbol de Craft.js (saneado en el servidor); Next.js lo renderiza con los mismos
  componentes. Plantillas: *Vitrina, Bodega, Sabor, Portafolio*.
* **Bloques propios y código seguro** (`/tienda/bloques`): se pueden *personalizar* los bloques predeterminados (portada,
  productos, categorías, FAQ…) y *crear* bloques nuevos. Un bloque es **datos, no código**: campos + consultas + plantilla + CSS.
  Las consultas eligen un modelo (productos, categorías, sedes, métodos de pago, promociones, páginas) y admiten **filtros
  anidados** (Y/O/NO, hasta 4 niveles y 25 condiciones), orden, límite, valores `{campo del bloque}`, `{parámetro de la URL}`
  y consultas hijas por fila. El servidor las compila a SQL parametrizado (columnas fijas, solo lectura, bajo RLS: nunca ve
  otro comercio). La plantilla es un lenguaje declarativo (`{{valor}}` siempre escapado, `#each/#if`, `money`, `bs`…); el HTML
  resultante y el CSS pasan por un saneador (sin scripts, eventos, formularios, `@import`, `position:fixed`…) al guardar, al
  servir y al pintar. El bloque «Código personalizado» y el campo CSS de cada bloque usan el mismo saneador. La tienda además
  envía una CSP defensiva. Pruebas: `packages/storefront-blocks/tests`, `storefront/tests`, `backend/commerce/tests`.
* **Dominios**: subdominio gratis `<slug>.<COMMERCE_BASE_DOMAIN>` + dominio propio vía Cloudflare for SaaS (reutiliza
  `backend/commerce/domains/`). Sin credenciales de Cloudflare, `COMMERCE_DOMAIN_DEV_AUTOVERIFY=true` los activa al instante (solo desarrollo).
* **Suscripciones**: 30 días de prueba; el comercio reporta el pago (Pago Móvil/Zelle/USDT) y un administrador de la
  plataforma lo aprueba (`/plataforma`). Vencida → 402 en el panel y tienda oculta.
* **POS**: ventas idempotentes por `clientRef` (cola offline sin duplicados), recálculo en el servidor, IGTF, vuelto,
  turnos con arqueo, devoluciones, factura fiscal según `fiscal_settings`.

## Variables de entorno nuevas

`backend/commerce/.env` (lo crea `apply.ps1 -AppLogins`): `COMMERCE_DB_*`. Opcionales: `COMMERCE_JWT_SECRET` (**obligatorio en
producción**), `COMMERCE_BASE_DOMAIN`, `COMMERCE_ADMIN_URL`, `COMMERCE_API_PUBLIC_URL`, `COMMERCE_TRIAL_DAYS`,
`COMMERCE_PLATFORM_PAGO_MOVIL|ZELLE|USDT` (datos de cobro de la suscripción). En producción agregar a `CORS_ORIGINS`
los orígenes del panel y reenviar `/api` al backend. Storefront: `COMMERCE_API_URL`.

## Pendiente / decisiones abiertas

1. **Apps Expo** sin ejecutar en dispositivo; impresora térmica Bluetooth por conectar (hoy `expo-print`).
2. **Facturación digital**: el documento fiscal se crea (`pending`); falta el adaptador de la imprenta digital.
3. **Conexión bancaria** (conciliación Pago Móvil/C2P): la base y los procedimientos están y probados; faltan los
   adaptadores por banco y el worker que llame `usp_auto_match_bank_tx`. Los POS cobran hoy con referencia manual.
4. Publicación del `event_outbox` (webhooks/ERP), correos de recordatorio de suscripción, pasarela de pago de planes.
"# mequ-ecommerce" 
