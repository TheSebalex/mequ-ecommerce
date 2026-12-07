// API PÚBLICA de la tienda (sin sesión). La consume el storefront (Next.js, SSR): resuelve el comercio por el
// dominio (`host`), entrega el tema, la página publicada y el catálogo, y recibe el checkout del visitante.
// Todo se lee con la sesión del comercio resuelto (RLS), nunca con permisos de plataforma.
import crypto from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { emptyTree, sanitizeTree } from "@ecom/storefront-blocks/tree";
import { orderTotals, rateOf, totalVes } from "@ecom/pos-core/pricing";
import { commerceConfig } from "../config.js";
import { HttpError, dec, money, withPlatform, withTenant } from "../db.js";
import { EMAIL_RE, bad, id, num, oneOf, parseJson, str } from "../lib.js";
import { buildStoreBundle } from "../services/storefront.js";
import { activeBlockMap, resolveTreeBlockData, treeContext } from "../services/customBlocks.js";
import { getSubscriptionState } from "../services/subscription.js";
import { loadRates, loadRatesSafe } from "../services/sales.js";
import { mediaUrl } from "./catalog.routes.js";
import { resolveHost } from "./domains.routes.js";

export const publicRouter = Router();

const readLimiter = rateLimit({ windowMs: 60_000, max: 240, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiadas solicitudes.", code: "RATE_LIMIT" } });
const writeLimiter = rateLimit({ windowMs: 60_000, max: 12, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados pedidos seguidos. Espera un minuto.", code: "RATE_LIMIT" } });
publicRouter.use(readLimiter);

/** Resuelve el comercio del request y verifica que su tienda esté visible (suscripción vigente y publicada). */
const store = (handler) => async (req, res, next) => {
  try {
    const host = String(req.query.host ?? req.headers["x-store-host"] ?? req.body?.host ?? "").toLowerCase();
    const slug = String(req.query.tenant ?? "").toLowerCase();
    // En desarrollo se permite ?tenant=<slug> cuando no hay dominio (localhost).
    let resolved = host ? await resolveHost(host) : null;
    if (!resolved && slug && !commerceConfig().isProduction) {
      const row = await withPlatform((db) => db.one("SELECT id, slug FROM dbo.tenants WHERE slug = @s AND status <> N'cancelled'", { s: slug }));
      resolved = row ? { tenantId: row.id, slug: row.slug } : null;
    }
    if (!resolved) throw new HttpError(404, "Tienda no encontrada", { code: "STORE_NOT_FOUND" });
    const out = await withTenant(resolved.tenantId, async (db) => {
      const settings = await db.one("SELECT * FROM dbo.storefront_settings WHERE tenant_id = @t", { t: resolved.tenantId });
      const sub = await getSubscriptionState(db, resolved.tenantId);
      if (!sub.usable || !settings?.is_published) throw new HttpError(404, "Esta tienda no está disponible por ahora.", { code: "STORE_OFFLINE" });
      return handler(req, res, db, { ...resolved, settings, sub });
    });
    if (!res.headersSent) res.json(out);
  } catch (error) {
    next(error);
  }
};

const productDto = (p) => ({
  id: p.product_id, variantId: p.variant_id, slug: p.slug, name: p.name, variantName: p.variant_name, sku: p.sku, price: Number(p.price), priceVes: p.price_ves == null ? null : Number(p.price_ves),
  compareAtPrice: p.compare_at_price == null ? null : Number(p.compare_at_price), currency: p.pricing_currency, available: p.available == null ? null : Number(p.available),
  imageUrl: p.image_key ? mediaUrl(p.image_key) : null, description: p.description, shortDescription: p.short_description, categoryId: p.primary_category_id, categorySlug: p.category_slug ?? null,
});

const catalogSelect = `
  SELECT c.product_id, c.variant_id, c.slug, c.name, c.variant_name, c.sku, c.price, c.price_ves, c.pricing_currency, c.available, p.description, p.short_description, p.primary_category_id,
         cat.slug AS category_slug, v.compare_at_price,
         (SELECT TOP 1 m.storage_key FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = p.id ORDER BY pm.sort_index) AS image_key
    FROM dbo.v_channel_catalog c JOIN dbo.products p ON p.id = c.product_id JOIN dbo.product_variants v ON v.id = c.variant_id LEFT JOIN dbo.categories cat ON cat.id = p.primary_category_id
   WHERE c.channel = N'online_store'`;

/** Todo lo que el layout de la tienda necesita en una sola llamada. */
publicRouter.get(
  "/store",
  store(async (_req, _res, db, ctx) => buildStoreBundle(db, { tenantId: ctx.tenantId, slug: ctx.slug, settings: ctx.settings })),
);

/** Página publicada por ruta ("/" por defecto). Si nunca se publicó devuelve un árbol vacío válido. */
publicRouter.get(
  "/page",
  store(async (req, _res, db) => {
    const route = `/${String(req.query.path ?? "/").replace(/^\/+/, "").replace(/\/+$/, "")}`.replace(/\/$/, "") || "/";
    const page = await db.one(
      `SELECT p.id, p.title, p.route_path, p.page_type, p.seo_title, p.seo_description, p.canonical_url, p.noindex, v.components_data
         FROM dbo.pages p LEFT JOIN dbo.page_versions v ON v.id = p.published_version_id WHERE p.route_path = @r AND p.status = N'published'`,
      { r: route },
    );
    if (!page) {
      const redirect = await db.one("SELECT to_path, status_code FROM dbo.url_redirects WHERE from_path = @r", { r: route });
      if (redirect) return { redirect: { to: redirect.to_path, status: redirect.status_code } };
      throw new HttpError(404, "Página no encontrada", { code: "NOT_FOUND" });
    }
    // Se vuelve a sanear al servir: lo que llega al visitante nunca depende de lo que haya quedado guardado.
    const blocks = await activeBlockMap(db);
    const { tree } = sanitizeTree(parseJson(page.components_data, emptyTree()), treeContext(blocks));
    // Query string de la visita (valores cortos): alimenta los filtros {url:'param'} de los bloques propios.
    const url = Object.fromEntries(Object.entries(req.query).filter(([k, v]) => typeof v === "string" && !["host", "tenant", "path"].includes(k)).slice(0, 10).map(([k, v]) => [k.slice(0, 32), v.slice(0, 200)]));
    const blockResults = await resolveTreeBlockData(db, tree, blocks, { url, mediaUrl });
    return { customBlocks: blocks, blockResults, title: page.title, route: page.route_path, type: page.page_type, tree, seo: { title: page.seo_title, description: page.seo_description, canonical: page.canonical_url, noindex: Boolean(page.noindex) } };
  }),
);

publicRouter.get(
  "/products",
  store(async (req, _res, db) => {
    const q = str(req.query.q, { name: "Búsqueda", max: 100 });
    const cat = str(req.query.category, { name: "Categoría", max: 255 });
    const limit = num(req.query.limit, { name: "limit", min: 1, max: 60, int: true }) ?? 24;
    const offset = num(req.query.offset, { name: "offset", min: 0, int: true }) ?? 0;
    const sort = oneOf(req.query.sort, ["new", "price_asc", "price_desc", "name"], { name: "Orden", fallback: "new" });
    const orderBy = { new: "p.created_at DESC", price_asc: "c.price ASC", price_desc: "c.price DESC", name: "c.name ASC" }[sort];
    const where = `AND (@q IS NULL OR c.name LIKE N'%' + @q + N'%') AND (@cat IS NULL OR cat.slug = @cat) AND (@feat = 0 OR cat.is_featured = 1)`;
    const params = { q, cat, feat: req.query.featured === "1", limit, offset };
    const rows = await db.query(`${catalogSelect} ${where} ORDER BY ${orderBy} OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, params);
    const total = await db.one(`SELECT COUNT(*) AS n FROM dbo.v_channel_catalog c JOIN dbo.products p ON p.id = c.product_id LEFT JOIN dbo.categories cat ON cat.id = p.primary_category_id WHERE c.channel = N'online_store' ${where}`, params);
    return { items: rows.map(productDto), total: total.n, limit, offset };
  }),
);

publicRouter.get(
  "/products/:slug",
  store(async (req, _res, db) => {
    const row = await db.one(`${catalogSelect} AND c.slug = @slug`, { slug: String(req.params.slug).toLowerCase() });
    if (!row) throw new HttpError(404, "Producto no encontrado", { code: "NOT_FOUND" });
    const images = await db.query("SELECT m.storage_key, m.alt_text FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = @p ORDER BY pm.sort_index", { p: row.product_id });
    const related = await db.query(`SELECT TOP 4 * FROM (${catalogSelect}) x WHERE x.slug <> @slug AND (@cat IS NULL OR x.primary_category_id = @cat) ORDER BY x.name`, { slug: row.slug, cat: row.primary_category_id ?? null });
    return { ...productDto(row), images: images.map((i) => ({ url: mediaUrl(i.storage_key), alt: i.alt_text })), related: related.map(productDto) };
  }),
);

publicRouter.get(
  "/sitemap",
  store(async (_req, _res, db) => ({
    pages: (await db.query("SELECT route_path, updated_at FROM dbo.pages WHERE status = N'published' AND noindex = 0")).map((p) => ({ path: p.route_path, updatedAt: p.updated_at })),
    products: (await db.query("SELECT slug, updated_at FROM dbo.products WHERE status = N'active' AND deleted_at IS NULL")).map((p) => ({ path: `/producto/${p.slug}`, updatedAt: p.updated_at })),
    categories: (await db.query("SELECT slug, updated_at FROM dbo.categories WHERE is_visible = 1")).map((c) => ({ path: `/productos?categoria=${c.slug}`, updatedAt: c.updated_at })),
  })),
);

// ---- checkout del visitante --------------------------------------------------------------------------------
/**
 * Crea el pedido de la tienda. Los precios, impuestos y la tasa los pone el servidor. Si el visitante informó
 * el pago (referencia de Pago Móvil/Zelle/transferencia) queda como `pending_verification` y el comercio (o la
 * conciliación bancaria) lo confirma; el stock queda apartado con vencimiento (usp_route_order).
 */
publicRouter.post(
  "/checkout",
  writeLimiter,
  store(async (req, res, db, ctx) => {
    const b = req.body ?? {};
    if (ctx.settings.mode !== "ecommerce") throw new HttpError(422, "Esta tienda no recibe pedidos en línea.", { code: "BUSINESS_RULE" });
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > 100) throw bad("El carrito está vacío o es demasiado grande.");
    const name = str(b.customer?.name, { name: "Nombre", required: true, min: 2, max: 255 });
    const phone = str(b.customer?.phone, { name: "Teléfono", required: true, min: 7, max: 30 });
    const email = str(b.customer?.email, { name: "Correo", max: 254 })?.toLowerCase() ?? null;
    if (email && !EMAIL_RE.test(email)) throw bad("Correo: formato inválido");
    const docNumber = str(b.customer?.documentNumber, { name: "Cédula/RIF", max: 20, pattern: /^[0-9A-Za-z-]+$/ });
    const ftype = oneOf(b.fulfillmentType, ["pickup", "shipping", "local_delivery"], { name: "Entrega", required: true });
    const pickupId = ftype === "pickup" ? id(b.pickupLocationId, "pickupLocationId") : null;
    const address = ftype !== "pickup" ? str(b.shippingAddress?.line, { name: "Dirección de entrega", required: true, min: 5, max: 500 }) : null;
    const clientRef = str(b.clientRef, { name: "clientRef", max: 100 }) ?? crypto.randomUUID();

    const dup = await db.one("SELECT id, number FROM dbo.orders WHERE client_ref = @r", { r: clientRef });
    if (dup) return { orderId: dup.id, number: Number(dup.number), duplicate: true };

    return db.tx(async (tx) => {
      const st = await tx.one("SELECT pricing_currency, prices_include_tax, reservation_minutes FROM dbo.tenant_settings WHERE tenant_id = @t", { t: ctx.tenantId });
      const ids = [...new Set(items.map((i) => id(i.variantId, "variantId")))];
      const vs = await tx.query(
        `SELECT c.variant_id, c.product_id, c.name, c.variant_name, c.sku, c.price, c.available, p.track_inventory, p.tax_rate_id, COALESCE(tr.rate, 16) AS tax_rate, COALESCE(tr.is_exempt, 0) AS is_exempt
           FROM dbo.v_channel_catalog c JOIN dbo.products p ON p.id = c.product_id LEFT JOIN dbo.tax_rates tr ON tr.id = p.tax_rate_id
          WHERE c.channel = N'online_store' AND c.variant_id IN (SELECT value FROM OPENJSON(@ids))`,
        { ids: JSON.stringify(ids) },
      );
      const byId = new Map(vs.map((v) => [v.variant_id, v]));
      const need = new Map();
      const lines = items.map((i, idx) => {
        const v = byId.get(id(i.variantId, "variantId"));
        if (!v) throw new HttpError(422, `El producto de la línea ${idx + 1} ya no está disponible.`, { code: "BUSINESS_RULE" });
        const qty = num(i.quantity, { name: "Cantidad", required: true, min: 1, max: 1000, int: true });
        need.set(v.variant_id, (need.get(v.variant_id) ?? 0) + qty);
        return { variantId: v.variant_id, v, quantity: qty, unitPrice: Number(v.price), taxRate: Number(v.tax_rate), isExempt: Boolean(v.is_exempt) };
      });
      for (const [vid, q] of need) {
        const v = byId.get(vid);
        if (v.track_inventory && v.available !== null && Number(v.available) < q) throw new HttpError(422, `Sin existencia suficiente de «${v.name}» (quedan ${Number(v.available)}).`, { code: "NO_STOCK" });
      }
      const totals = orderTotals(lines, { pricesIncludeTax: Boolean(st.prices_include_tax) });
      const method = b.paymentMethodId ? await tx.one("SELECT id, currency, name FROM dbo.payment_methods WHERE id = @id AND is_active = 1 AND available_online = 1", { id: id(b.paymentMethodId, "paymentMethodId") }) : null;
      if (b.paymentMethodId && !method) throw new HttpError(422, "Ese método de pago no está disponible.", { code: "BUSINESS_RULE" });
      const rates = await loadRates(tx, ctx.tenantId, [st.pricing_currency, method?.currency ?? "VES"]);

      // Cliente: se reutiliza por documento/teléfono; si no existe se crea.
      let customer = docNumber ? await tx.one("SELECT id FROM dbo.customers WHERE document_number = @d", { d: docNumber }) : await tx.one("SELECT TOP 1 id FROM dbo.customers WHERE phone = @p", { p: phone });
      if (!customer) {
        customer = { id: crypto.randomUUID() };
        await tx.query("INSERT INTO dbo.customers (id, tenant_id, document_type, document_number, name, email, phone) VALUES (@id, @t, @dt, @dn, @n, @e, @p)", {
          id: customer.id, t: ctx.tenantId, dt: docNumber ? "V" : null, dn: docNumber, n: name, e: email, p: phone,
        });
      }
      const orderId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO dbo.orders (id, tenant_id, channel, customer_id, customer_name, customer_document, customer_phone, status, fulfillment_type, pickup_location_id, shipping_address,
                                 currency, exchange_rate, subtotal, discount_total, tax_total, total, total_ves, notes, client_ref, attribution)
         VALUES (@id, @t, N'online_store', @cid, @name, @doc, @phone, N'pending', @ftype, @pickup, @addr, @cur, @rate, @sub, 0, @tax, @total, @totalVes, @notes, @ref, @attr)`,
        {
          id: orderId, t: ctx.tenantId, cid: customer.id, name, doc: docNumber, phone, ftype, pickup: pickupId,
          addr: address ? JSON.stringify({ line: address, city: str(b.shippingAddress?.city, { name: "Ciudad", max: 100 }), state: str(b.shippingAddress?.state, { name: "Estado", max: 100 }), reference: str(b.shippingAddress?.reference, { name: "Punto de referencia", max: 255 }), latitude: num(b.shippingAddress?.latitude, { name: "Latitud", min: -90, max: 90 }), longitude: num(b.shippingAddress?.longitude, { name: "Longitud", min: -180, max: 180 }) }) : null,
          cur: st.pricing_currency, rate: dec(rateOf(rates, st.pricing_currency), 20, 8), sub: money(totals.subtotal), tax: money(totals.tax_total), total: money(totals.total),
          totalVes: dec(totalVes(totals.total, st.pricing_currency, rates), 20, 2), notes: str(b.notes, { name: "Notas", max: 1000 }), ref: clientRef,
          attr: b.attribution && typeof b.attribution === "object" ? JSON.stringify(Object.fromEntries(Object.entries(b.attribution).slice(0, 8).map(([k, v]) => [String(k).slice(0, 30), String(v).slice(0, 200)]))) : null,
        },
      );
      for (const l of totals.lines) {
        await tx.query(
          `INSERT INTO dbo.order_items (tenant_id, order_id, variant_id, product_name, variant_name, sku, quantity, unit_price, tax_rate_id, tax_rate, tax_amount, line_total)
           VALUES (@t, @o, @v, @pn, @vn, @sku, @q, @up, @trid, @tr, @tax, @total)`,
          { t: ctx.tenantId, o: orderId, v: l.variantId, pn: l.v.name, vn: l.v.variant_name, sku: l.v.sku, q: l.quantity, up: money(l.unitPrice), trid: l.v.tax_rate_id ?? null, tr: l.isExempt ? 0 : l.taxRate, tax: money(l.tax), total: money(l.total) },
        );
      }
      // Pago informado por el visitante (queda por verificar).
      const ref = str(b.paymentReference, { name: "Referencia de pago", max: 100 });
      if (method && ref) {
        const payRate = rateOf(rates, method.currency);
        const inMethodCurrency = method.currency === st.pricing_currency ? totals.total : (totals.total * rateOf(rates, st.pricing_currency)) / payRate;
        await tx.query(
          `INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, currency, amount, exchange_rate, amount_ves, amount_order_currency, reference, status)
           VALUES (@t, @o, @pm, @cur, @amt, @rate, @ves, @applied, @ref, N'pending_verification')`,
          { t: ctx.tenantId, o: orderId, pm: method.id, cur: method.currency, amt: money(Math.round(inMethodCurrency * 10000) / 10000), rate: dec(payRate, 20, 8), ves: dec(totalVes(totals.total, st.pricing_currency, rates), 20, 2), applied: money(totals.total), ref },
        );
      }
      const routed = await tx.proc("dbo.usp_route_order", { order: orderId }, { n_fo: "int" });
      await tx.proc("dbo.usp_refresh_order_payment", { order: orderId }, { new_status: "nvarchar(20)" });
      const o = await tx.one("SELECT number, payment_status FROM dbo.orders WHERE id = @id", { id: orderId });
      res.status(201);
      return { orderId, number: Number(o.number), total: totals.total, currency: st.pricing_currency, totalVes: totalVes(totals.total, st.pricing_currency, rates), paymentStatus: o.payment_status, reservedMinutes: st.reservation_minutes, fulfillmentOrders: routed.n_fo };
    });
  }),
);

/** Seguimiento de un pedido por número + teléfono (sin cuenta). */
publicRouter.get(
  "/orders/:number",
  store(async (req, _res, db) => {
    const phone = str(req.query.phone, { name: "Teléfono", required: true, min: 7, max: 30 }).replace(/\D/g, "");
    const o = await db.one("SELECT id, number, status, payment_status, fulfillment_status, fulfillment_type, total, currency, placed_at, customer_phone FROM dbo.orders WHERE number = @n AND channel = N'online_store'", { n: Number(req.params.number) });
    if (!o || String(o.customer_phone ?? "").replace(/\D/g, "").slice(-10) !== phone.slice(-10)) throw new HttpError(404, "No encontramos un pedido con esos datos.", { code: "NOT_FOUND" });
    return { number: Number(o.number), status: o.status, paymentStatus: o.payment_status, fulfillmentStatus: o.fulfillment_status, fulfillmentType: o.fulfillment_type, total: Number(o.total), currency: o.currency, placedAt: o.placed_at };
  }),
);

