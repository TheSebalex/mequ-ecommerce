// Alta de productos: producto + variante por defecto + publicación en los canales + stock inicial.
import crypto from "node:crypto";
import { slugify } from "../lib.js";
import { HttpError, money } from "../db.js";

/** Slug único dentro del comercio (agrega -2, -3… si ya existe). */
export const uniqueProductSlug = async (db, base, ignoreId = null) => {
  const root = slugify(base) || "producto";
  for (let i = 0; i < 50; i += 1) {
    const slug = i === 0 ? root : `${root}-${i + 1}`;
    const hit = await db.one("SELECT id FROM dbo.products WHERE slug = @slug AND (@ignore IS NULL OR id <> @ignore)", { slug, ignore: ignoreId });
    if (!hit) return slug;
  }
  return `${root}-${crypto.randomUUID().slice(0, 6)}`;
};

/**
 * Crea un producto simple con su variante por defecto.
 * @param {object} p  { name, price, description?, shortDescription?, sku?, barcode?, cost?, taxCode?('G'|'R'|'A'|'E'),
 *                      trackInventory?, stock?, locationId?, categoryId?, mediaId?, status?, channels? }
 */
export const createProduct = async (db, tenantId, userId, p) => {
  const productId = crypto.randomUUID();
  const variantId = crypto.randomUUID();
  const slug = await uniqueProductSlug(db, p.slug || p.name);

  let taxRateId = null;
  if (p.taxCode) {
    const t = await db.one("SELECT TOP 1 id FROM dbo.tax_rates WHERE code = @c AND (tenant_id = @tid OR tenant_id IS NULL) ORDER BY tenant_id DESC", { c: p.taxCode, tid: tenantId });
    taxRateId = t?.id ?? null;
  }

  await db.query(
    `INSERT INTO dbo.products (id, tenant_id, kind, name, slug, description, short_description, primary_category_id, tax_rate_id,
                               unit, is_weighable, track_inventory, status, seo_title, seo_description)
     VALUES (@id, @tid, N'simple', @name, @slug, @desc, @short, @cat, @tax, @unit, @weigh, @track, @status, @seoT, @seoD);
     INSERT INTO dbo.product_variants (id, tenant_id, product_id, sku, barcode, price, compare_at_price, cost, is_default)
     VALUES (@vid, @tid, @id, @sku, @barcode, @price, @compare, @cost, 1);`,
    {
      id: productId, vid: variantId, tid: tenantId, name: p.name, slug, desc: p.description ?? null, short: p.shortDescription ?? null,
      cat: p.categoryId ?? null, tax: taxRateId, unit: p.unit ?? "unit", weigh: Boolean(p.isWeighable), track: Boolean(p.trackInventory),
      status: p.status ?? "active", seoT: p.seoTitle ?? null, seoD: p.seoDescription ?? null,
      sku: p.sku ?? null, barcode: p.barcode ?? null, price: money(p.price), compare: p.compareAtPrice == null ? money(null) : money(p.compareAtPrice),
      cost: p.cost == null ? money(null) : money(p.cost),
    },
  );

  if (p.categoryId) {
    await db.query("INSERT INTO dbo.product_categories (tenant_id, product_id, category_id) VALUES (@tid, @pid, @cid)", { tid: tenantId, pid: productId, cid: p.categoryId });
  }
  if (p.mediaId) {
    await db.query("INSERT INTO dbo.product_media (tenant_id, product_id, media_id, sort_index) VALUES (@tid, @pid, @mid, 0)", { tid: tenantId, pid: productId, mid: p.mediaId });
  }

  // Publicación en los canales activos (o los pedidos)
  await db.query(
    `INSERT INTO dbo.product_publications (tenant_id, product_id, channel_id)
     SELECT @tid, @pid, id FROM dbo.sales_channels WHERE is_active = 1 AND (@channels IS NULL OR code IN (SELECT value FROM OPENJSON(@channels)))`,
    { tid: tenantId, pid: productId, channels: p.channels ? JSON.stringify(p.channels) : null },
  );

  if (p.trackInventory && Number(p.stock) > 0) {
    let locationId = p.locationId;
    if (!locationId) {
      const s = await db.one("SELECT default_location_id FROM dbo.tenant_settings WHERE tenant_id = @tid", { tid: tenantId });
      locationId = s?.default_location_id;
    }
    if (!locationId) throw new HttpError(422, "Configura una sede principal antes de cargar inventario.", { code: "BUSINESS_RULE" });
    await db.query(
      `INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity, reason, created_by)
       VALUES (@tid, @vid, @loc, N'initial', @qty, N'Inventario inicial', @uid)`,
      { tid: tenantId, vid: variantId, loc: locationId, qty: Number(p.stock), uid: userId },
    );
  }
  return { id: productId, variantId, slug };
};
