// Datos de desarrollo: 2 comercios completos, usuarios, catálogo, clientes, ventas históricas y un pago de suscripción
// pendiente. Usa la API real (registro, recorrido, catálogo, POS), así que sirve también de prueba de humo.
//   Uso (API corriendo):  node commerce/scripts/seed-dev.mjs [http://localhost:3000]
// Es idempotente: si el comercio ya existe, inicia sesión y completa lo que falte.
import { withPlatform, closePools } from "../db.js";

const BASE = (process.argv[2] || "http://localhost:3000") + "/v2";
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};
const must = (r, what) => {
  if (r.status >= 400) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

const OWNERS = [
  { email: "demo@arepera.test", password: "Demo-1234!", fullName: "Dueño Arepera", businessName: "La Arepera Demo", slug: "arepera-demo", businessType: "restaurant", planCode: "tienda_pos", template: "sabor", rate: "BCV", rif: "J-40123456-7" },
  { email: "demo@ferre.test", password: "Demo-1234!", fullName: "Dueño Ferretería", businessName: "Ferretería El Tornillo", slug: "ferre-demo", businessType: "ferreteria", planCode: "tienda_pos", template: "bodega", rate: "custom", rif: "J-50000000-1" },
];

const CATALOG = {
  "arepera-demo": {
    categories: ["Arepas", "Bebidas", "Postres"],
    products: [
      ["Reina Pepiada", 4.5, "Arepas", "AR-001", 120], ["Pabellón", 5.5, "Arepas", "AR-002", 100], ["Domino", 3.8, "Arepas", "AR-003", 90],
      ["Carne Mechada", 5.2, "Arepas", "AR-004", 80], ["Cachapa con queso", 6, "Arepas", "AR-005", 60], ["Papelón con limón", 1.5, "Bebidas", "BE-001", 200],
      ["Malta", 1.2, "Bebidas", "BE-002", 150], ["Jugo de parchita", 2, "Bebidas", "BE-003", 100], ["Café negro", 1, "Bebidas", "BE-004", 300],
      ["Quesillo", 3, "Postres", "PO-001", 40], ["Tres leches", 3.5, "Postres", "PO-002", 30], ["Torta de chocolate", 3.2, "Postres", "PO-003", 3],
    ],
    customers: [["V", "12345678", "Ana Pérez", "04141234567"], ["V", "15555555", "Luis Rojas", "04247654321"], ["J", "298765432", "Inversiones Ávila C.A.", "02125550100", 30]],
  },
  "ferre-demo": {
    categories: ["Herramientas", "Tornillería", "Medición"],
    products: [
      ["Taladro 1/2\"", 45, "Herramientas", "HE-001", 15], ["Martillo", 8, "Herramientas", "HE-002", 40], ["Destornillador set", 12, "Herramientas", "HE-003", 25],
      ["Tornillos 1\" caja x100", 3, "Tornillería", "TO-001", 200], ["Tuercas M8 x50", 2.5, "Tornillería", "TO-002", 120], ["Cinta métrica 5 m", 6, "Medición", "ME-001", 50],
    ],
    customers: [["V", "20111222", "María Gómez", "04161112233"]],
  },
};

const seedTenant = async (o) => {
  console.log(`\n== ${o.businessName}`);
  let r = await call("POST", "/auth/register", { body: { email: o.email, password: o.password, fullName: o.fullName, businessName: o.businessName, slug: o.slug, businessType: o.businessType, planCode: o.planCode, acceptTerms: true } });
  if (r.status === 409 && ["EMAIL_TAKEN", "SLUG_TAKEN"].includes(r.data.code)) r = await call("POST", "/auth/login", { body: { identifier: o.email, password: o.password } });
  const token = must(r, "registro/login").token;
  const A = (m, p, body) => call(m, p, { token, body });

  // --- recorrido obligatorio (cada paso es idempotente)
  const ob = (await A("GET", "/onboarding")).data;
  const todo = new Set(ob.steps.filter((s) => !s.done).map((s) => s.key));
  if (todo.has("business")) must(await A("POST", "/onboarding/business", { tradeName: o.businessName, legalName: `${o.businessName} C.A.`, rif: o.rif, fiscalAddress: "Av. Principal, Caracas", phone: "02125550000", isSpecialTaxpayer: o.slug === "arepera-demo" }), "business");
  if (todo.has("currency")) must(await A("POST", "/onboarding/currency", { pricingCurrency: "USD", rateSource: o.rate, customRate: o.rate === "custom" ? 905.5 : undefined, showVesPrices: true, pricesIncludeTax: true }), "currency");
  if (todo.has("location")) must(await A("POST", "/onboarding/location", { name: "Tienda principal", address: "Av. Principal", city: "Caracas", state: "Distrito Capital", phone: "02125550000", sellsInPerson: true, shipsOrders: true, localDelivery: true, isPickupPoint: true }), "location");
  if (todo.has("template")) must(await A("POST", "/onboarding/template", { templateKey: o.template }), "template");

  const spec = CATALOG[o.slug];
  // El primer producto entra por el recorrido (el catálogo del panel exige recorrido completo).
  if (todo.has("product")) {
    const [name, price, , sku, stock] = spec.products[0];
    must(await A("POST", "/onboarding/product", { name, price, sku, stock, trackInventory: true, taxCode: "G" }), "product");
  }
  if (todo.has("payments")) {
    const methods = (await A("GET", "/onboarding")).data.current.payments;
    must(await A("POST", "/onboarding/payments", { methods: methods.map((m) => ({ id: m.id, enabled: true, details: m.method_type === "pago_movil" ? { bank: "0134", phone: "04141234567", rif: o.rif } : m.method_type === "zelle" ? { email: `pagos@${o.slug}.test`, holder: o.businessName } : {} })) }), "payments");
  }
  if (todo.has("tour")) must(await A("POST", "/onboarding/tour/complete"), "tour");

  // --- catálogo
  const cats = new Map();
  for (const name of spec.categories) {
    const c = await A("POST", "/catalog/categories", { name });
    if (c.status < 300) cats.set(name, c.data.id);
  }
  if (!cats.size) for (const c of (await A("GET", "/catalog/categories")).data.items) cats.set(c.name, c.id);
  const existing = (await A("GET", "/catalog/products?limit=200")).data.items;
  const have = existing.map((p) => p.sku);
  for (const [name, price, cat, sku, stock] of spec.products) {
    const found = existing.find((p) => p.sku === sku);
    if (found) {
      if (!found.categoryId) await A("PUT", `/catalog/products/${found.id}`, { categoryId: cats.get(cat), description: `${name}, hecho al momento.` });
      continue;
    }
    must(await A("POST", "/catalog/products", { name, price, sku, categoryId: cats.get(cat), trackInventory: true, stock, taxCode: "G", description: `${name}, hecho al momento.` }), `producto ${name}`);
  }
  void have;

  // --- tienda en modo e-commerce con WhatsApp y redes
  must(await A("PUT", "/storefront/settings", { mode: o.template === "sabor" || o.template === "bodega" ? "ecommerce" : "catalog", slogan: "Sabor venezolano, hecho al momento", whatsappNumber: "584141234567", whatsappButton: true, socialLinks: { instagram: `https://instagram.com/${o.slug}` }, defaultSeoTitle: o.businessName, defaultSeoDescription: `Pide en línea en ${o.businessName}`, isPublished: true }), "storefront");

  // --- clientes
  for (const [dt, dn, name, phone, terms] of spec.customers) {
    await A("POST", "/admin/customers", { documentType: dt, documentNumber: dn, name, phone, kind: terms ? "company" : "person", paymentTermsDays: terms ?? null, creditLimit: terms ? 5000 : null });
  }

  // --- segunda sede (el plan multisede se activa abajo para el primer comercio)
  return { token, A };
};

const main = async () => {
  // Tasas BCV de los últimos 15 días (las ventas históricas se valoran a la tasa de su fecha).
  await withPlatform(async (db) => {
    for (let d = 15; d >= 4; d--) {
      await db.query(
        `DECLARE @from datetimeoffset(3) = DATEADD(day, -@d, CAST(CAST(SYSDATETIMEOFFSET() AS date) AS datetimeoffset(3)));
         IF NOT EXISTS (SELECT 1 FROM dbo.exchange_rates WHERE tenant_id IS NULL AND source = N'BCV' AND base_currency = N'USD' AND effective_from = @from)
           INSERT INTO dbo.exchange_rates (tenant_id, source, base_currency, quote_currency, rate, value_date, effective_from)
           VALUES (NULL, N'BCV', N'USD', N'VES', @r, CAST(@from AS date), @from)`,
        { d, r: { __typed: true, type: (await import("tedious")).TYPES.Decimal, value: Math.round((860 + (15 - d) * 1.6) * 10000) / 10000, options: { precision: 20, scale: 8 } } },
      );
    }
  });
  const sessions = {};
  for (const o of OWNERS) sessions[o.slug] = await seedTenant(o);

  // --- plataforma: administrador, plan multisede aprobado a la arepera y un pago pendiente de la ferretería
  await withPlatform(async (db) => {
    const exists = await db.one("SELECT id FROM dbo.users WHERE email = N'admin@plataforma.test'");
    if (!exists) {
      const bcrypt = (await import("bcryptjs")).default;
      await db.query("INSERT INTO dbo.users (email, username, full_name, password_hash, is_platform_admin, email_verified_at) VALUES (N'admin@plataforma.test', N'admin', N'Admin Plataforma', @h, 1, SYSDATETIMEOFFSET())", { h: await bcrypt.hash("Admin-1234!", 10) });
    }
  });

  // admin de plataforma = también miembro de la arepera para poder entrar al panel y aprobar pagos
  await withPlatform(async (db) => {
    await db.query(
      `INSERT INTO dbo.tenant_members (tenant_id, user_id, role_id, is_owner)
       SELECT t.id, u.id, (SELECT id FROM dbo.roles WHERE tenant_id IS NULL AND code = N'admin'), 0
         FROM dbo.tenants t CROSS JOIN dbo.users u
        WHERE t.slug = N'arepera-demo' AND u.email = N'admin@plataforma.test'
          AND NOT EXISTS (SELECT 1 FROM dbo.tenant_members m WHERE m.tenant_id = t.id AND m.user_id = u.id)`,
    );
  });

  // pago de suscripción pendiente (ferretería → multisede anual)
  const fer = sessions["ferre-demo"];
  const bill = (await fer.A("GET", "/billing")).data;
  if (!bill.payments.length) {
    const price = bill.plans.find((p) => p.code === "multisede").prices.find((x) => x.intervalMonths === 12);
    await fer.A("POST", "/billing/pay", { planPriceId: price.id, currencyPaid: "USD", method: "zelle", reference: "ZELLE-SEED-0001", amountPaid: price.totalUsd });
  }

  // --- bloque propio de ejemplo (La Arepera): consulta con filtros anidados + página /ofertas que lo usa
  const arepera = sessions["arepera-demo"];
  if (!(await arepera.A("GET", "/storefront/blocks")).data.items.some((b) => b.key === "ofertas")) {
    must(await arepera.A("PUT", "/storefront/blocks/ofertas", { kind: "custom", label: "Ofertas del día", description: "Arepas y postres económicos, con filtros anidados.", definition: {
      fields: [{ key: "titulo", label: "Título", type: "text", default: "Ofertas del día" }, { key: "maximo", label: "Precio máximo (USD)", type: "number", default: 5 }],
      queries: [{ id: "productos", model: "products", limit: 6, sort: [{ field: "price", dir: "asc" }], filter: { type: "group", op: "and", not: false, items: [
        { type: "cond", field: "price", cmp: "lte", value: { prop: "maximo" } },
        { type: "group", op: "or", not: false, items: [
          { type: "cond", field: "categorySlug", cmp: "eq", value: "arepas" },
          { type: "cond", field: "categorySlug", cmp: "eq", value: "postres" },
        ] },
      ] } }],
      html: '<section class="mx-auto max-w-6xl px-4 py-12"><h2 class="font-sf-heading text-2xl font-bold text-sf-text">{{titulo}}</h2><div class="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-3">{{#each productos}}<a href="{{url}}" class="rounded-sf border border-sf-text/10 bg-sf-bg p-4 shadow-sm"><p class="font-semibold text-sf-text">{{name}}</p><p class="mt-1 font-bold text-sf-primary">{{money price}} <span class="text-xs font-normal text-sf-muted">· {{bs price}}</span></p></a>{{else}}<p class="text-sm text-sf-muted">Sin ofertas por ahora.</p>{{/each}}</div></section>',
      css: "",
    } }), "bloque ofertas");
  }
  const pages = (await arepera.A("GET", "/storefront")).data.pages;
  if (!pages.some((p) => p.routePath === "/ofertas")) {
    const created = must(await arepera.A("POST", "/storefront/pages", { title: "Ofertas", routePath: "/ofertas" }), "página ofertas");
    const tree = { ROOT: { type: { resolvedName: "Page" }, isCanvas: true, props: {}, nodes: ["n1"], linkedNodes: {} }, n1: { type: { resolvedName: "Custom" }, props: { block: "ofertas", values: { titulo: "Ofertas del día", maximo: 5 } }, nodes: [], parent: "ROOT" } };
    must(await arepera.A("PUT", `/storefront/pages/${created.id}`, { tree }), "guardar ofertas");
    must(await arepera.A("POST", `/storefront/pages/${created.id}/publish`), "publicar ofertas");
  }

  // --- equipo y ventas de la arepera
  const are = sessions["arepera-demo"];
  const team = (await are.A("GET", "/admin/team")).data;
  const cashier = team.roles.find((r) => r.code === "cashier");
  if (!team.items.some((m) => m.username === "cajero")) must(await are.A("POST", "/admin/team", { fullName: "Carla Cajera", username: "cajero", password: "Caja-1234!", roleId: cashier.id }), "cajero");

  const boot = (await are.A("GET", "/pos/bootstrap")).data;
  const reg = boot.registers[0] ?? { id: (await are.A("POST", "/pos/registers", { name: "Caja 1", locationId: boot.locationId })).data.id };
  const ses = (await are.A("POST", "/pos/sessions/open", { registerId: reg.id, openingAmounts: boot.paymentMethods.filter((m) => m.type === "cash").map((m) => ({ paymentMethodId: m.id, amount: m.currency === "USD" ? 20 : 2000 })) })).data;
  const salesNow = (await are.A("GET", `/pos/sales?sessionId=${ses.id}`)).data.items.length;
  if (salesNow === 0) {
    const pm = (n) => boot.paymentMethods.find((m) => m.name === n);
    const prod = boot.products.filter((p) => p.sku?.startsWith("AR") || p.sku?.startsWith("BE") || p.sku === "PO-001");
    const rate = boot.rates.USD;
    let n = 0;
    for (let day = 13; day >= 0; day--) {
      for (let k = 0; k < 2 + (day % 3); k++) {
        const items = [prod[(day + k) % prod.length], prod[(day * 3 + k + 1) % prod.length]].map((p) => ({ variantId: p.variantId, quantity: 1 + ((day + k) % 3) }));
        const total = items.reduce((s, i) => s + boot.products.find((p) => p.variantId === i.variantId).price * i.quantity, 0);
        const when = new Date(Date.now() - day * 86400000 - k * 3600000);
        const payments = k % 2 ? [{ paymentMethodId: pm("Efectivo USD").id, amount: Math.ceil(total) }] : [{ paymentMethodId: pm("Pago Móvil").id, amount: Math.round(total * rate * 100) / 100, reference: `PM${String(++n).padStart(8, "0")}` }];
        const r = await are.A("POST", "/pos/sales", { clientRef: `seed-${day}-${k}`, sessionId: ses.id, deviceId: "seed", offlineCreatedAt: when.toISOString(), items, payments });
        if (r.status >= 400) throw new Error(`venta seed: ${JSON.stringify(r.data)}`);
      }
    }
    console.log(`  ${n ? "ventas históricas creadas" : ""}`);
  }

  // --- un pedido online pendiente de verificación (para probar confirmación de pagos)
  const store = (await call("GET", `/public/store?host=arepera-demo.localhost`)).data;
  const online = (await call("GET", `/public/orders/1?host=arepera-demo.localhost&phone=0`)).status; // calentar caché; ignora resultado
  void online;
  if (store.paymentMethods) {
    const prods = (await call("GET", `/public/products?host=arepera-demo.localhost&limit=3`)).data.items;
    const pm = store.paymentMethods.find((m) => m.name === "Pago Móvil");
    const ck = await call("POST", "/public/checkout", { body: { host: "arepera-demo.localhost", clientRef: "seed-online-1", items: prods.slice(0, 2).map((p) => ({ variantId: p.variantId, quantity: 2 })), customer: { name: "Luis Rojas", phone: "04247654321", documentNumber: "15555555" }, fulfillmentType: "pickup", pickupLocationId: store.pickupPoints[0].id, paymentMethodId: pm.id, paymentReference: "SEED-ONLINE-0001" } });
    console.log(`  pedido online #${ck.data.number ?? "(ya existía)"} por verificar`);
  }

  console.log("\nListo. Cuentas:");
  for (const o of OWNERS) console.log(`  ${o.email}  /  ${o.password}   (${o.businessName})`);
  console.log("  cajero  /  Caja-1234!   (usuario de caja en La Arepera Demo)");
  console.log("  admin@plataforma.test  /  Admin-1234!   (administrador de la plataforma; aprueba pagos en /plataforma)");
  await closePools();
};

main().catch(async (e) => {
  console.error("SEED FALLÓ:", e.message);
  await closePools().catch(() => {});
  process.exit(1);
});
