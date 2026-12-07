// Prueba de integración de la API v2 contra SQL Server REAL (BD COMMERCE_POS_TEST).
// Preparar:  ./database/apply.ps1 -Database COMMERCE_POS_TEST -Rebuild -AppLogins
// Correr:    npm run test:commerce   (se omite sola si no hay credenciales en backend/commerce/.env)
process.env.COMMERCE_DB_NAME = process.env.COMMERCE_TEST_DB || "COMMERCE_POS_TEST";
process.env.COMMERCE_CRONS = "false";
process.env.COMMERCE_BASE_DOMAIN = "tiendas.test";
process.env.COMMERCE_DOMAIN_DEV_AUTOVERIFY = "true";
process.env.NODE_ENV = "test";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";

const { getCommerceConfig } = await import("../config.js");
const cfg = getCommerceConfig();
const SKIP = !cfg.db.app.user || !cfg.db.platform.user ? "faltan credenciales (backend/commerce/.env)" : false;

let server, base, closePools, withPlatform;
const uniq = crypto.randomBytes(3).toString("hex");

const call = async (method, path, { token, body, headers } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* sin cuerpo */
  }
  return { status: res.status, data };
};

before(async () => {
  if (SKIP) return;
  const { createCommerceRouter, closePools: cp } = await import("../index.js");
  ({ withPlatform } = await import("../db.js"));
  closePools = cp;
  const app = express();
  app.use("/v2", createCommerceRouter());
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/v2`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (closePools) await closePools();
});

// Estado compartido entre pasos (el flujo es secuencial a propósito: es el recorrido real de un comercio).
const S = { slug: `arepera-${uniq}`, email: `dueno-${uniq}@test.com`, password: "Clave-segura-123" };

test("registro: valida, crea el comercio completo y devuelve sesión", { skip: SKIP }, async () => {
  assert.equal((await call("POST", "/auth/register", { body: { email: "no-es-correo" } })).status, 400);
  const avail = await call("GET", `/auth/slug-available?slug=${S.slug}`);
  assert.equal(avail.data.ok, true);
  assert.equal((await call("GET", "/auth/slug-available?slug=dashboard")).data.reason, "reserved");

  const r = await call("POST", "/auth/register", {
    body: { email: S.email, password: S.password, fullName: "Dueño Prueba", businessName: "La Arepera Test", slug: S.slug, businessType: "restaurant", planCode: "tienda_pos", acceptTerms: true },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.token);
  assert.equal(r.data.onboarding.completed, false);
  assert.equal(r.data.onboarding.next, "business");
  S.token = r.data.token;
  S.tenantId = r.data.tenant.id;
  assert.match(r.data.tenant.storeUrl, new RegExp(`${S.slug}\\.tiendas\\.test`));

  assert.equal((await call("POST", "/auth/register", { body: { email: S.email, password: S.password, fullName: "Otro", businessName: "Otra", slug: `x-${uniq}`, acceptTerms: true } })).status, 409, "correo repetido");
  assert.equal((await call("POST", "/auth/register", { body: { email: `b-${uniq}@t.com`, password: S.password, fullName: "Otro", businessName: "Otra", slug: S.slug, acceptTerms: true } })).data.code, "SLUG_TAKEN");
  assert.equal((await call("POST", "/auth/register", { body: { email: `c-${uniq}@t.com`, password: S.password, fullName: "Otro", businessName: "Otra", slug: `y-${uniq}` } })).status, 400, "exige aceptar términos");
});

test("login y /me: suscripción de prueba y permisos del dueño", { skip: SKIP }, async () => {
  assert.equal((await call("POST", "/auth/login", { body: { identifier: S.email, password: "mala-clave-1" } })).status, 401);
  const l = await call("POST", "/auth/login", { body: { identifier: S.email, password: S.password } });
  assert.equal(l.status, 200);
  S.token = l.data.token;
  const me = await call("GET", "/auth/me", { token: S.token });
  assert.equal(me.data.tenant.slug, S.slug);
  assert.equal(me.data.subscription.status, "trialing");
  assert.equal(me.data.subscription.planCode, "tienda_pos");
  assert.ok(me.data.subscription.daysLeft >= 29);
  assert.equal(me.data.isOwner, true);
  assert.equal((await call("GET", "/auth/me")).status, 401);
});

test("recorrido OBLIGATORIO: el panel y el POS responden 403 hasta completarlo", { skip: SKIP }, async () => {
  for (const path of ["/catalog/products", "/inventory/levels", "/pos/bootstrap", "/orders", "/admin/dashboard", "/storefront", "/domains"]) {
    const r = await call("GET", path, { token: S.token });
    assert.equal(r.status, 403, path);
    assert.equal(r.data.code, "ONBOARDING_REQUIRED", path);
  }
  // el tour no se puede saltar al principio
  const early = await call("POST", "/onboarding/tour/complete", { token: S.token });
  assert.equal(early.status, 409);
  assert.ok(early.data.details.missing.includes("business"));
});

test("recorrido: 4 plantillas, cada paso guarda su configuración real", { skip: SKIP }, async () => {
  const t = await call("GET", "/templates?businessType=restaurant");
  assert.deepEqual(t.data.templates.map((x) => x.key).sort(), ["bodega", "portafolio", "sabor", "vitrina"]);
  assert.equal(t.data.suggested, "sabor");

  let r = await call("POST", "/onboarding/business", { token: S.token, body: { tradeName: "La Arepera Test", legalName: "La Arepera Test C.A.", rif: "J-40123456-7", fiscalAddress: "Av. Principal, Caracas", isSpecialTaxpayer: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call("POST", "/onboarding/business", { token: S.token, body: { tradeName: "X", rif: "mal" } })).status, 400);

  r = await call("POST", "/onboarding/currency", { token: S.token, body: { pricingCurrency: "USD", rateSource: "BCV", showVesPrices: true, pricesIncludeTax: true } });
  assert.equal(r.status, 200);
  r = await call("POST", "/onboarding/location", { token: S.token, body: { name: "Local Chacao", address: "Chacao", city: "Caracas", sellsInPerson: true, isPickupPoint: true } });
  assert.equal(r.status, 200);

  assert.equal((await call("POST", "/onboarding/template", { token: S.token, body: { templateKey: "no-existe" } })).status, 400);
  r = await call("POST", "/onboarding/template", { token: S.token, body: { templateKey: "sabor" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.applied.mode, "catalog");

  r = await call("POST", "/onboarding/product", { token: S.token, body: { name: "Reina Pepiada", price: 4.5, sku: "RP-1", trackInventory: true, stock: 50, taxCode: "G" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  S.productId = r.data.product.id;

  const cur = await call("GET", "/onboarding", { token: S.token });
  const methods = cur.data.current.payments;
  assert.ok(methods.length >= 5);
  r = await call("POST", "/onboarding/payments", { token: S.token, body: { methods: methods.map((m) => ({ id: m.id, enabled: !/zelle/i.test(m.name), details: m.method_type === "pago_movil" ? { bank: "0134", phone: "04141234567", rif: "J-40123456-7" } : {} })) } });
  assert.equal(r.status, 200);
  assert.equal(r.data.completed, false, "aún falta el tour");
  assert.equal(r.data.next, "tour");

  // Sigue bloqueado hasta terminar el tour
  assert.equal((await call("GET", "/catalog/products", { token: S.token })).status, 403);
  r = await call("POST", "/onboarding/tour/complete", { token: S.token });
  assert.equal(r.status, 200);
  assert.equal(r.data.completed, true);
  assert.ok(r.data.completed_at);
  assert.equal((await call("GET", "/catalog/products", { token: S.token })).status, 200);
});

test("catálogo: crear, buscar, actualizar y archivar con variante por defecto", { skip: SKIP }, async () => {
  const list = await call("GET", "/catalog/products?q=reina", { token: S.token });
  assert.equal(list.data.total, 1);
  assert.equal(list.data.items[0].onHand, 50);
  assert.equal(list.data.items[0].price, 4.5);
  S.variantId = list.data.items[0].variantId;

  const cat = await call("POST", "/catalog/categories", { token: S.token, body: { name: "Arepas" } });
  assert.equal(cat.status, 201);
  const p = await call("POST", "/catalog/products", { token: S.token, body: { name: "Pabellón", price: 7, sku: "PAB-1", trackInventory: true, stock: 20, taxCode: "G", categoryId: cat.data.id } });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.equal((await call("POST", "/catalog/products", { token: S.token, body: { name: "Repetido", price: 1, sku: "PAB-1" } })).status, 409, "SKU duplicado");
  assert.equal((await call("POST", "/catalog/products", { token: S.token, body: { name: "Malo", price: -3 } })).status, 400);

  const up = await call("PUT", `/catalog/products/${p.data.id}`, { token: S.token, body: { price: 8.25, description: "Con carne mechada" } });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const got = await call("GET", `/catalog/products/${p.data.id}`, { token: S.token });
  assert.equal(got.data.price, 8.25);
  assert.equal(got.data.description, "Con carne mechada");
  assert.equal(got.data.stock.length, 1);
  S.pabellon = got.data;
});

test("POS: turno, venta con pago mixto + IGTF, idempotencia, stock, recibo y arqueo", { skip: SKIP }, async () => {
  const boot = await call("GET", "/pos/bootstrap", { token: S.token });
  assert.equal(boot.status, 200, JSON.stringify(boot.data));
  assert.equal(boot.data.tenant.isSpecialTaxpayer, true);
  assert.ok(boot.data.rates.USD > 0, "hay tasa BCV");
  assert.equal(boot.data.products.length, 2);
  const usdCash = boot.data.paymentMethods.find((m) => m.name === "Efectivo USD");
  const pagoMovil = boot.data.paymentMethods.find((m) => m.name === "Pago Móvil");
  assert.ok(usdCash && pagoMovil);
  assert.equal(usdCash.igtfApplies, true);

  const reg = await call("POST", "/pos/registers", { token: S.token, body: { name: "Caja 1", locationId: boot.data.locationId } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const ses = await call("POST", "/pos/sessions/open", { token: S.token, body: { registerId: reg.data.id, openingAmounts: [{ paymentMethodId: usdCash.id, amount: 20 }] } });
  assert.equal(ses.status, 201, JSON.stringify(ses.data));
  const resumed = await call("POST", "/pos/sessions/open", { token: S.token, body: { registerId: reg.data.id } });
  assert.equal(resumed.data.resumed, true);
  S.sessionId = ses.data.id;

  const rate = boot.data.rates.USD;
  const clientRef = crypto.randomUUID();
  const sale = {
    clientRef, sessionId: S.sessionId, deviceId: "test-device",
    customer: { documentType: "V", documentNumber: "12345678", name: "Ana Pérez", phone: "04141234567" },
    items: [{ variantId: S.variantId, quantity: 4 }],
    payments: [
      { paymentMethodId: usdCash.id, amount: 10 },
      { paymentMethodId: pagoMovil.id, amount: Math.round((18 - 10) * rate * 100) / 100, reference: `00${uniq}12` },
    ],
  };
  const noRef = await call("POST", "/pos/sales", { token: S.token, body: { ...sale, clientRef: crypto.randomUUID(), payments: [{ paymentMethodId: pagoMovil.id, amount: 100 }] } });
  assert.equal(noRef.status, 400, "Pago Móvil exige referencia");
  const under = await call("POST", "/pos/sales", { token: S.token, body: { ...sale, clientRef: crypto.randomUUID(), payments: [{ paymentMethodId: usdCash.id, amount: 5 }] } });
  assert.equal(under.status, 422);
  assert.equal(under.data.code, "UNDERPAID");

  const r1 = await call("POST", "/pos/sales", { token: S.token, body: sale });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  const rc = r1.data.receipt;
  assert.equal(rc.total, 18);
  assert.equal(rc.paymentStatus, "paid");
  assert.equal(rc.fulfillmentStatus, "fulfilled");
  assert.equal(rc.status, "completed");
  assert.ok(rc.number > 0);
  assert.equal(rc.payments.length, 2);
  assert.equal(rc.payments[0].igtf, 0.3, "IGTF 3% de $10");
  assert.ok(Math.abs(rc.igtfVes - 0.3 * rate) < 0.02);
  assert.equal(rc.customer.document, "V-12345678");
  assert.equal(rc.items[0].quantity, 4);
  S.orderId = rc.id;

  const r2 = await call("POST", "/pos/sales", { token: S.token, body: sale });
  assert.equal(r2.status, 200, "reintento con el mismo clientRef");
  assert.equal(r2.data.duplicate, true);
  assert.equal(r2.data.receipt.id, rc.id);
  assert.equal((await call("GET", `/pos/sales/${rc.id}`, { token: S.token })).data.number, rc.number);

  const p = await call("GET", "/catalog/products?q=reina", { token: S.token });
  assert.equal(p.data.items[0].onHand, 46, "el inventario baja al despachar (50 - 4)");

  // sin stock suficiente
  const big = await call("POST", "/pos/sales", { token: S.token, body: { ...sale, clientRef: crypto.randomUUID(), items: [{ variantId: S.variantId, quantity: 500 }], payments: [{ paymentMethodId: usdCash.id, amount: 5000 }] } });
  assert.equal(big.status, 422);
  assert.equal(big.data.code, "NO_STOCK");

  // vuelto: paga $20 por $4.5
  const cash = await call("POST", "/pos/sales", { token: S.token, body: { clientRef: crypto.randomUUID(), sessionId: S.sessionId, items: [{ variantId: S.variantId, quantity: 1 }], payments: [{ paymentMethodId: usdCash.id, amount: 20 }] } });
  assert.equal(cash.status, 201, JSON.stringify(cash.data));
  assert.equal(cash.data.receipt.payments[0].change, 15.5);
  assert.equal(cash.data.receipt.payments[0].appliedToOrder, 4.5);
  assert.ok(Math.abs(cash.data.receipt.payments[0].igtf - 0.135) < 0.0001, "IGTF sobre lo cobrado neto del vuelto (4,5 x 3%)");

  // venta hecha sin conexión (offline): se acepta aunque el turno ya no esté, y respeta la hora del dispositivo
  const off = await call("POST", "/pos/sales", { token: S.token, body: { clientRef: crypto.randomUUID(), sessionId: S.sessionId, offlineCreatedAt: new Date(Date.now() - 3600_000).toISOString(), items: [{ variantId: S.variantId, quantity: 1 }], payments: [{ paymentMethodId: usdCash.id, amount: 4.5 }] } });
  assert.equal(off.status, 201);

  // devolución desde la caja: reingresa stock y reembolsa
  const item = (await call("GET", `/orders/${rc.id}`, { token: S.token })).data.items[0];
  const ret = await call("POST", "/pos/returns", { token: S.token, body: { orderId: rc.id, refundMethod: "original", lines: [{ orderItemId: item.id, quantity: 1, reason: "changed_mind", condition: "resellable" }] } });
  assert.equal(ret.status, 201, JSON.stringify(ret.data));
  assert.equal(ret.data.refunded, 4.5);
  assert.equal((await call("GET", "/catalog/products?q=reina", { token: S.token })).data.items[0].onHand, 46 - 1 - 1 + 1);
  const over = await call("POST", "/pos/returns", { token: S.token, body: { orderId: rc.id, lines: [{ orderItemId: item.id, quantity: 4 }] } });
  assert.equal(over.status, 422, "no se devuelve más de lo vendido");

  // arqueo
  const sum = await call("GET", `/pos/sessions/${S.sessionId}/summary`, { token: S.token });
  assert.equal(sum.status, 200);
  assert.ok(sum.data.sales.count >= 3);
  const usdRow = sum.data.methods.find((m) => m.name === "Efectivo USD");
  assert.equal(usdRow.opening, 20);
  const close = await call("POST", `/pos/sessions/${S.sessionId}/close`, { token: S.token, body: { counts: [{ paymentMethodId: usdCash.id, countedAmount: usdRow.expected }] } });
  assert.equal(close.status, 200, JSON.stringify(close.data));
  assert.equal(close.data.session.status, "closed");
  assert.equal(close.data.methods.find((m) => m.name === "Efectivo USD").difference, 0);
  const afterClose = await call("POST", "/pos/sales", { token: S.token, body: { ...sale, clientRef: crypto.randomUUID() } });
  assert.equal(afterClose.data.code, "SESSION_CLOSED");
});

test("tienda pública: resolución por subdominio, tema, página publicada, catálogo y checkout", { skip: SKIP }, async () => {
  const host = `${S.slug}.tiendas.test`;
  const store = await call("GET", `/public/store?host=${host}`);
  assert.equal(store.status, 200, JSON.stringify(store.data));
  assert.equal(store.data.tenant.name, "La Arepera Test");
  assert.equal(store.data.templateKey, "sabor");
  assert.equal(store.data.settings.mode, "catalog");
  assert.ok(store.data.theme.primary.startsWith("#"));
  assert.equal((await call("GET", "/public/store?host=no-existe.tiendas.test")).status, 404);

  const page = await call("GET", `/public/page?host=${host}&path=/`);
  assert.equal(page.status, 200);
  assert.equal(page.data.tree.ROOT.type.resolvedName, "Page");
  assert.ok(Object.values(page.data.tree).some((n) => n.type.resolvedName === "Hero"));
  assert.equal((await call("GET", `/public/page?host=${host}&path=/no-existe`)).status, 404);

  const products = await call("GET", `/public/products?host=${host}`);
  assert.equal(products.data.total, 2);
  const reina = products.data.items.find((p) => p.slug === "reina-pepiada");
  assert.equal(reina.price, 4.5);
  assert.ok(reina.priceVes > 3000, "precio en Bs a la tasa BCV");
  const one = await call("GET", `/public/products/pabellon?host=${host}`);
  assert.equal(one.data.name, "Pabellón");
  assert.equal(one.data.price, 8.25);

  // sabor = catálogo (pide por WhatsApp): no hay checkout online
  const blocked = await call("POST", "/public/checkout", { body: { host, items: [{ variantId: reina.variantId, quantity: 1 }] } });
  assert.equal(blocked.status, 422);

  // pasa a modo ecommerce y compra
  assert.equal((await call("PUT", "/storefront/settings", { token: S.token, body: { mode: "ecommerce", whatsappNumber: "584141234567" } })).status, 200);
  const info = await call("GET", `/public/store?host=${host}`);
  const method = info.data.paymentMethods.find((m) => m.name === "Pago Móvil");
  assert.ok(method && !info.data.paymentMethods.some((m) => /zelle/i.test(m.name)), "solo métodos activos y online");
  assert.equal(method.details.bank, "0134");
  const pickup = info.data.pickupPoints[0];
  const ref = crypto.randomUUID();
  const ck = await call("POST", "/public/checkout", {
    body: { host, clientRef: ref, items: [{ variantId: reina.variantId, quantity: 2 }], customer: { name: "Luis Rojas", phone: "04247654321", documentNumber: "15555555" }, fulfillmentType: "pickup", pickupLocationId: pickup.id, paymentMethodId: method.id, paymentReference: `PM${uniq}99` },
  });
  assert.equal(ck.status, 201, JSON.stringify(ck.data));
  assert.equal(ck.data.total, 9);
  assert.equal(ck.data.paymentStatus, "pending_verification");
  assert.equal((await call("POST", "/public/checkout", { body: { host, clientRef: ref, items: [{ variantId: reina.variantId, quantity: 2 }], customer: { name: "Luis Rojas", phone: "04247654321" }, fulfillmentType: "pickup", pickupLocationId: pickup.id } })).data.duplicate, true);
  const track = await call("GET", `/public/orders/${ck.data.number}?host=${host}&phone=04247654321`);
  assert.equal(track.data.paymentStatus, "pending_verification");
  assert.equal((await call("GET", `/public/orders/${ck.data.number}?host=${host}&phone=04120000000`)).status, 404, "teléfono distinto");

  // el comercio confirma el pago manual → pedido pagado
  const order = await call("GET", `/orders/${ck.data.orderId}`, { token: S.token });
  assert.equal(order.data.fulfillment[0].hold_reason, "awaiting_payment");
  const rv = await call("POST", `/orders/${ck.data.orderId}/payments/${order.data.payments[0].id}/review`, { token: S.token, body: { decision: "confirm" } });
  assert.equal(rv.data.paymentStatus, "paid");
  const after = await call("GET", `/orders/${ck.data.orderId}`, { token: S.token });
  assert.equal(after.data.fulfillment[0].status, "open");
  const ful = await call("POST", `/orders/${ck.data.orderId}/fulfill`, { token: S.token, body: {} });
  assert.equal(ful.status, 200, JSON.stringify(ful.data));
  assert.equal((await call("GET", `/orders/${ck.data.orderId}`, { token: S.token })).data.status, "completed");
});

test("editor: guardar el árbol de Craft.js lo sanea y publicar crea una versión", { skip: SKIP }, async () => {
  const sf = await call("GET", "/storefront", { token: S.token });
  const home = sf.data.pages.find((p) => p.routePath === "/");
  const edit = await call("GET", `/storefront/pages/${home.id}`, { token: S.token });
  const tree = edit.data.tree;
  const heroId = Object.keys(tree).find((k) => tree[k].type?.resolvedName === "Hero");
  tree[heroId].props.title = "Título editado";
  tree[heroId].props.ctaHref = "javascript:alert(1)";
  tree.evil = { type: { resolvedName: "Script" }, props: {}, nodes: [], parent: "ROOT" };
  tree.ROOT.nodes.push("evil");
  const put = await call("PUT", `/storefront/pages/${home.id}`, { token: S.token, body: { tree, seoTitle: "Mi tienda" } });
  assert.equal(put.status, 200);
  assert.ok(put.data.warnings.length >= 1);
  const pub = await call("POST", `/storefront/pages/${home.id}/publish`, { token: S.token });
  assert.equal(pub.data.version, 2);
  const live = await call("GET", `/public/page?host=${S.slug}.tiendas.test&path=/`);
  assert.equal(live.data.tree[heroId].props.title, "Título editado");
  assert.equal(live.data.tree[heroId].props.ctaHref, "", "URL peligrosa eliminada");
  assert.equal(live.data.tree.evil, undefined);
  // cambiar de plantilla reemplaza tema y páginas
  assert.equal((await call("POST", "/storefront/template", { token: S.token, body: { templateKey: "vitrina" } })).status, 200);
  assert.equal((await call("GET", `/public/store?host=${S.slug}.tiendas.test`)).data.templateKey, "vitrina");
});

const OFERTAS = {
  label: "Ofertas",
  definition: {
    fields: [{ key: "titulo", label: "Título", type: "text", default: "Ofertas" }, { key: "maximo", label: "Máximo", type: "number", default: 6 }],
    queries: [{
      id: "productos", model: "products", limit: 6, sort: [{ field: "price", dir: "asc" }],
      filter: { type: "group", op: "and", items: [
        { type: "cond", field: "price", cmp: "lte", value: { url: "max" } },
        { type: "group", op: "or", items: [
          { type: "cond", field: "name", cmp: "contains", value: "pepiada" },
          { type: "cond", field: "name", cmp: "contains", value: "Pabell" },
          { type: "cond", field: "categorySlug", cmp: "eq", value: "x'; DROP TABLE dbo.products;--" },
        ] },
      ] },
    }],
    html: "<section><h2>{{titulo}}</h2><script>alert(1)</script>{{#each productos}}<a href=\"{{url}}\" onclick=\"x()\">{{name}} {{money price}}</a>{{else}}<p>Sin ofertas</p>{{/each}}</section>",
    css: "h2{color:red;position:fixed} @import url(//evil.test/x.css);",
  },
};

test("bloques propios: crear, consultar con filtros anidados, sanear y servir", { skip: SKIP }, async () => {
  const host = `${S.slug}.tiendas.test`;
  assert.equal((await call("PUT", "/storefront/blocks/Mal_Nombre", { token: S.token, body: OFERTAS })).status, 400);
  assert.equal((await call("PUT", "/storefront/blocks/ofertas", { token: S.token, body: { ...OFERTAS, definition: { ...OFERTAS.definition, html: "{{#each x}}" } } })).status, 400, "plantilla sin cerrar");
  const saved = await call("PUT", "/storefront/blocks/ofertas", { token: S.token, body: OFERTAS });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const list = await call("GET", "/storefront/blocks", { token: S.token });
  const mine = list.data.items.find((b) => b.key === "ofertas");
  assert.ok(!/position\s*:\s*fixed|@import/.test(mine.def.css), "el CSS se sanea al guardar");

  // vista previa: la consulta corre con RLS y filtra (la condición con SQL inyectado es solo un valor)
  const run = await call("POST", "/storefront/blocks/run", { token: S.token, body: { definition: OFERTAS.definition, url: { max: "100" } } });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  assert.equal(run.data.results.productos.length, 2);
  assert.equal(run.data.results.productos[0].name, "Reina Pepiada");
  const cheap = await call("POST", "/storefront/blocks/run", { token: S.token, body: { definition: OFERTAS.definition, url: { max: "5" } } });
  assert.equal(cheap.data.results.productos.length, 1, "filtro {url:max} aplicado");
  const noRef = await call("POST", "/storefront/blocks/run", { token: S.token, body: { definition: OFERTAS.definition } });
  assert.equal(noRef.data.results.productos.length, 2, "condición con referencia sin resolver se omite");

  // página con el bloque; el árbol con un bloque inexistente pierde ese nodo
  const created = await call("POST", "/storefront/pages", { token: S.token, body: { title: "Ofertas", routePath: "/ofertas" } });
  const tree = { ROOT: { type: { resolvedName: "Page" }, isCanvas: true, props: {}, nodes: ["a", "b"], linkedNodes: {} },
    a: { type: { resolvedName: "Custom" }, props: { block: "ofertas", values: { titulo: "<b>Hoy</b>", maximo: 3 } }, nodes: [], parent: "ROOT" },
    b: { type: { resolvedName: "Custom" }, props: { block: "fantasma", values: {} }, nodes: [], parent: "ROOT" } };
  const put = await call("PUT", `/storefront/pages/${created.data.id}`, { token: S.token, body: { tree } });
  assert.equal(put.status, 200);
  assert.equal((await call("POST", `/storefront/pages/${created.data.id}/publish`, { token: S.token })).status, 200);
  const live = await call("GET", `/public/page?host=${host}&path=/ofertas&max=100`);
  assert.equal(live.status, 200);
  assert.equal(live.data.tree.b, undefined);
  assert.equal(live.data.tree.a.props.values.titulo, "<b>Hoy</b>", "el texto se guarda tal cual; se escapa al pintar");
  assert.equal(live.data.blockResults.a.productos.length, 2);
  assert.ok(live.data.customBlocks.ofertas.def.html.length > 0);

  // desactivar/borrar
  assert.equal((await call("DELETE", "/storefront/blocks/ofertas", { token: S.token })).status, 200);
  assert.equal((await call("GET", `/public/page?host=${host}&path=/ofertas`)).data.tree.a, undefined, "sin definición el bloque deja de servirse");
});

test("suscripción: plan, reporte de pago, aprobación y vencimiento", { skip: SKIP }, async () => {
  const plans = await call("GET", "/plans");
  assert.deepEqual(plans.data.plans.map((p) => p.code), ["tienda", "tienda_pos", "multisede", "enterprise"]);
  const bill = await call("GET", "/billing", { token: S.token });
  const price = bill.data.plans.find((p) => p.code === "multisede").prices.find((x) => x.intervalMonths === 12);
  assert.equal(price.amountPerMonthUsd, 75);

  const pay = await call("POST", "/billing/pay", { token: S.token, body: { planPriceId: price.id, currencyPaid: "USD", method: "zelle", reference: `ZL-${uniq}`, amountPaid: 900 } });
  assert.equal(pay.status, 201, JSON.stringify(pay.data));
  assert.equal((await call("POST", "/billing/pay", { token: S.token, body: { planPriceId: price.id, currencyPaid: "USD", method: "zelle", reference: `ZL-${uniq}`, amountPaid: 900 } })).status, 409, "referencia repetida");
  assert.equal((await call("GET", "/billing/admin/payments", { token: S.token })).status, 403, "solo la plataforma");

  // el comercio con plan "tienda_pos" no tiene multisede ni más de 1 sede hasta que apruebe la plataforma
  assert.equal((await call("POST", "/inventory/locations", { token: S.token, body: { name: "Segunda sede" } })).status, 403);

  // un administrador de la plataforma aprueba
  await withPlatform((db) => db.query("UPDATE dbo.users SET is_platform_admin = 1 WHERE email = @e", { e: S.email }));
  const pending = await call("GET", "/billing/admin/payments", { token: S.token });
  assert.ok(pending.data.items.some((p) => p.id === pay.data.id));
  const ok = await call("POST", `/billing/admin/payments/${pay.data.id}/review`, { token: S.token, body: { decision: "approve" } });
  assert.equal(ok.data.status, "approved");
  await withPlatform((db) => db.query("UPDATE dbo.users SET is_platform_admin = 0 WHERE email = @e", { e: S.email }));

  const me = await call("GET", "/auth/me", { token: S.token });
  assert.equal(me.data.subscription.status, "active");
  assert.equal(me.data.subscription.planCode, "multisede");
  assert.ok(me.data.subscription.daysLeft > 360);
  assert.equal((await call("POST", "/inventory/locations", { token: S.token, body: { name: "Segunda sede", kind: "warehouse" } })).status, 201, "multisede permite más sedes");

  // vencida => 402 en el panel, tienda pública oculta, pero billing sigue disponible
  await withPlatform((db) => db.query("UPDATE dbo.subscriptions SET current_period_end = DATEADD(day, -10, SYSDATETIMEOFFSET()) WHERE tenant_id = @t", { t: S.tenantId }));
  const blocked = await call("GET", "/catalog/products", { token: S.token });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.data.code, "SUBSCRIPTION_REQUIRED");
  assert.equal((await call("GET", "/billing", { token: S.token })).status, 200);
  assert.equal((await call("GET", `/public/store?host=${S.slug}.tiendas.test`)).status, 404);
  await withPlatform((db) => db.query("UPDATE dbo.subscriptions SET current_period_end = DATEADD(day, 30, SYSDATETIMEOFFSET()), status = N'active' WHERE tenant_id = @t", { t: S.tenantId }));
  assert.equal((await call("GET", "/catalog/products", { token: S.token })).status, 200);
});

test("dominios personalizados: plan, validación, activación y resolución", { skip: SKIP }, async () => {
  const list = await call("GET", "/domains", { token: S.token });
  assert.equal(list.status, 200);
  assert.equal(list.data.items[0].kind, "subdomain");
  for (const bad of ["localhost", "192.168.1.1", "https://x", "tiendas.test", "api.tiendas.test"]) {
    assert.equal((await call("POST", "/domains", { token: S.token, body: { hostname: bad } })).status, 400, bad);
  }
  const host = `tienda-${uniq}.midominio.com`;
  const add = await call("POST", "/domains", { token: S.token, body: { hostname: `https://${host}/inicio` } });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  assert.equal(add.data.hostname, host);
  assert.equal(add.data.status, "active", "en desarrollo se activa al instante");
  assert.equal((await call("POST", "/domains", { token: S.token, body: { hostname: host } })).status, 409);

  const bundle = await call("GET", `/public/store?host=${host}`);
  assert.equal(bundle.status, 200, "el dominio propio resuelve a la tienda");
  assert.equal(bundle.data.tenant.slug, S.slug);
  assert.equal((await call("POST", `/domains/${add.data.id}/primary`, { token: S.token })).status, 200);
  const me = await call("GET", "/auth/me", { token: S.token });
  assert.equal(me.data.tenant.storeUrl, `https://${host}`);
  const sub = list.data.items[0];
  assert.equal((await call("DELETE", `/domains/${sub.id}`, { token: S.token })).status, 422, "el subdominio no se quita");
  assert.equal((await call("DELETE", `/domains/${add.data.id}`, { token: S.token })).status, 200);
  assert.equal((await call("GET", `/public/store?host=${host}`)).status, 404 === 404 ? 404 : 0);
});

test("aislamiento: otro comercio no ve ni toca datos ajenos (RLS + permisos)", { skip: SKIP }, async () => {
  const slug2 = `ferre-${uniq}`;
  const reg = await call("POST", "/auth/register", { body: { email: `ferre-${uniq}@test.com`, password: S.password, fullName: "Dueño Ferre", businessName: "Ferretería Test", slug: slug2, businessType: "ferreteria", planCode: "tienda_pos", acceptTerms: true } });
  assert.equal(reg.status, 200);
  const t2 = reg.data.token;
  // completa el recorrido mínimo
  const steps = [
    ["business", { tradeName: "Ferretería Test", rif: "J-50000000-1" }], ["currency", { pricingCurrency: "USD", rateSource: "custom", customRate: 905.5 }],
    ["location", { name: "Tienda" }], ["template", { templateKey: "bodega" }], ["product", { name: "Taladro", price: 45, stock: 3 }],
  ];
  for (const [step, body] of steps) assert.equal((await call("POST", `/onboarding/${step}`, { token: t2, body })).status, 200, step);
  const methods = (await call("GET", "/onboarding", { token: t2 })).data.current.payments;
  await call("POST", "/onboarding/payments", { token: t2, body: { methods: methods.map((m) => ({ id: m.id, enabled: true })) } });
  assert.equal((await call("POST", "/onboarding/tour/complete", { token: t2 })).data.completed, true);

  const mine = await call("GET", "/catalog/products", { token: t2 });
  assert.equal(mine.data.total, 1);
  assert.equal(mine.data.items[0].name, "Taladro");
  assert.equal((await call("GET", `/catalog/products/${S.productId}`, { token: t2 })).status, 404, "producto ajeno");
  const foreignOrder = await call("GET", `/orders/${S.orderId}`, { token: t2 });
  assert.equal(foreignOrder.status, 404, `pedido ajeno: ${JSON.stringify(foreignOrder.data)}`);
  assert.equal((await call("PUT", `/catalog/products/${S.productId}`, { token: t2, body: { price: 0.01 } })).status, 404, "no se puede modificar el producto ajeno");
  assert.equal((await call("GET", `/pos/sessions/${S.sessionId}/summary`, { token: t2 })).status, 404);
  assert.equal((await call("GET", "/orders", { token: t2 })).data.total, 0);
  const run2 = await call("POST", "/storefront/blocks/run", { token: t2, body: { definition: { queries: [{ id: "todo", model: "products", limit: 60 }], html: "<p>x</p>" } } });
  assert.deepEqual(run2.data.results.todo.map((p) => p.name), ["Taladro"], "las consultas de bloques respetan RLS");
  assert.equal((await call("GET", "/storefront/blocks", { token: t2 })).data.items.length, 0);

  // tasa propia solo para ese comercio
  const r1 = await call("GET", "/admin/rates", { token: t2 });
  const r0 = await call("GET", "/admin/rates", { token: S.token });
  assert.ok(Math.abs(r1.data.current.USD - 905.5) < 0.001, "la ferretería usa su tasa");
  assert.ok(Math.abs(r0.data.current.USD - 905.5) > 1, "la arepera sigue en BCV");
  assert.equal((await call("GET", "/catalog/products?limit=999", { token: t2 })).status, 400, "el límite de página está acotado");
  assert.equal((await call("GET", "/catalog/products?limit=200", { token: t2 })).data.total, 1);

  // un token de otro comercio con tid manipulado no sirve (firma)
  const [h, p, s] = t2.split(".");
  const forged = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), tid: S.tenantId })).toString("base64url")}.${s}`;
  assert.equal((await call("GET", "/catalog/products", { token: forged })).status, 401);
});

test("equipo: un cajero solo puede vender, no administrar", { skip: SKIP }, async () => {
  const roles = (await call("GET", "/admin/team", { token: S.token })).data.roles;
  const cashier = roles.find((r) => r.code === "cashier");
  assert.ok(cashier);
  const mk = await call("POST", "/admin/team", { token: S.token, body: { fullName: "Carla Caja", username: `carla${uniq}`, password: "Clave-cajera-1", roleId: cashier.id } });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const login = await call("POST", "/auth/login", { body: { identifier: `carla${uniq}`, password: "Clave-cajera-1" } });
  assert.equal(login.status, 200);
  const ct = login.data.token;
  assert.equal((await call("GET", "/pos/bootstrap", { token: ct })).status, 200, "puede abrir el POS");
  assert.equal((await call("POST", "/catalog/products", { token: ct, body: { name: "No", price: 1 } })).status, 403, "no crea productos");
  assert.equal((await call("GET", "/admin/team", { token: ct })).status, 403);
  assert.equal((await call("PUT", "/admin/settings", { token: ct, body: { taxes: { igtfRate: 0 } } })).status, 403);
  // desactivar al cajero cierra su sesión de inmediato
  assert.equal((await call("PATCH", `/admin/team/${mk.data.id}`, { token: S.token, body: { isActive: false } })).status, 200);
  assert.equal((await call("GET", "/pos/bootstrap", { token: ct })).status, 401);
});

test("dashboard: resume ventas, canales y suscripción", { skip: SKIP }, async () => {
  const d = await call("GET", "/admin/dashboard?days=7", { token: S.token });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.ok(d.data.totals.orders >= 3);
  assert.ok(d.data.totals.revenue > 0);
  assert.ok(d.data.byChannel.some((c) => c.channel === "pos"));
  assert.ok(d.data.topProducts[0].name);
  assert.equal(d.data.subscription.status, "active");
});
