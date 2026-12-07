// Catálogo: productos (con variante por defecto), categorías e imágenes.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import sharp from "sharp";
import { requirePermission } from "../auth.js";
import { commerceConfig } from "../config.js";
import { HttpError, money, withTenant } from "../db.js";
import { bad, bool, id, num, oneOf, slugify, str, tenantRoute } from "../lib.js";
import { createProduct, uniqueProductSlug } from "../services/catalog.js";

export const catalogRouter = Router();
const canWrite = requirePermission("catalog.write");

const PUBLIC_DIR = path.resolve(process.cwd(), "public", "commerce");
const mediaUrl = (key) => `${commerceConfig().apiPublicUrl}/public/commerce/${key}`;

const productSelect = `
  SELECT p.id, p.name, p.slug, p.description, p.short_description, p.status, p.track_inventory, p.unit, p.is_weighable,
         p.primary_category_id, c.name AS category_name, p.tax_rate_id, tr.code AS tax_code, tr.rate AS tax_rate,
         v.id AS variant_id, v.sku, v.barcode, v.price, v.compare_at_price, v.cost,
         COALESCE((SELECT SUM(il.on_hand) FROM dbo.inventory_levels il WHERE il.variant_id = v.id), 0) AS on_hand,
         COALESCE((SELECT SUM(il.available) FROM dbo.inventory_levels il WHERE il.variant_id = v.id), 0) AS available,
         (SELECT TOP 1 m.storage_key FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = p.id ORDER BY pm.sort_index) AS image_key,
         p.created_at, p.updated_at
    FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_default = 1
    LEFT JOIN dbo.categories c ON c.id = p.primary_category_id
    LEFT JOIN dbo.tax_rates tr ON tr.id = p.tax_rate_id`;

const productDto = (r) => ({
  id: r.id, variantId: r.variant_id, name: r.name, slug: r.slug, description: r.description, shortDescription: r.short_description,
  status: r.status, trackInventory: Boolean(r.track_inventory), unit: r.unit, isWeighable: Boolean(r.is_weighable),
  categoryId: r.primary_category_id, categoryName: r.category_name, taxCode: r.tax_code ?? "G", taxRate: r.tax_rate == null ? 16 : Number(r.tax_rate),
  sku: r.sku, barcode: r.barcode, price: Number(r.price), compareAtPrice: r.compare_at_price == null ? null : Number(r.compare_at_price),
  cost: r.cost == null ? null : Number(r.cost), onHand: Number(r.on_hand), available: Number(r.available),
  imageUrl: r.image_key ? mediaUrl(r.image_key) : null, createdAt: r.created_at, updatedAt: r.updated_at,
});

catalogRouter.get(
  "/products",
  tenantRoute(async (req, _res, db) => {
    const q = str(req.query.q, { name: "Búsqueda", max: 100 });
    const limit = num(req.query.limit, { name: "limit", min: 1, max: 200, int: true }) ?? 50;
    const offset = num(req.query.offset, { name: "offset", min: 0, int: true }) ?? 0;
    const status = oneOf(req.query.status, ["draft", "active", "archived"], { name: "Estado" });
    const where = `WHERE p.deleted_at IS NULL AND (@status IS NULL OR p.status = @status)
                   AND (@q IS NULL OR p.name LIKE N'%' + @q + N'%' OR v.sku LIKE N'%' + @q + N'%' OR v.barcode = @q)
                   AND (@cat IS NULL OR p.primary_category_id = @cat)`;
    const params = { q, status, cat: req.query.categoryId ? id(req.query.categoryId, "categoryId") : null, limit, offset };
    const rows = await db.query(`${productSelect} ${where} ORDER BY p.created_at DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, params);
    const total = await db.one(`SELECT COUNT(*) AS n FROM dbo.products p JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_default = 1 ${where}`, params);
    return { items: rows.map(productDto), total: total.n, limit, offset };
  }),
);

catalogRouter.get(
  "/products/:id",
  tenantRoute(async (req, _res, db) => {
    const row = await db.one(`${productSelect} WHERE p.id = @id AND p.deleted_at IS NULL`, { id: id(req.params.id) });
    if (!row) throw new HttpError(404, "Producto no encontrado", { code: "NOT_FOUND" });
    const stock = await db.query(
      "SELECT il.location_id, l.name AS location, il.on_hand, il.committed, il.available FROM dbo.inventory_levels il JOIN dbo.locations l ON l.id = il.location_id WHERE il.variant_id = @v",
      { v: row.variant_id },
    );
    return { ...productDto(row), stock };
  }),
);

const readProduct = (b, { partial = false } = {}) => {
  const r = (v, o) => (partial && v === undefined ? undefined : v);
  return {
    name: str(b.name, { name: "Nombre", required: !partial, min: 2, max: 255 }),
    price: num(b.price, { name: "Precio", required: !partial, min: 0, max: 1e9 }),
    sku: str(b.sku, { name: "SKU", max: 64 }),
    barcode: str(b.barcode, { name: "Código de barras", max: 32 }),
    description: str(b.description, { name: "Descripción", max: 4000 }),
    shortDescription: str(b.shortDescription, { name: "Descripción corta", max: 500 }),
    cost: num(b.cost, { name: "Costo", min: 0, max: 1e9 }),
    compareAtPrice: num(b.compareAtPrice, { name: "Precio anterior", min: 0, max: 1e9 }),
    taxCode: oneOf(b.taxCode, ["G", "R", "A", "E"], { name: "Alícuota", fallback: partial ? undefined : "G" }),
    trackInventory: r(b.trackInventory === undefined ? undefined : bool(b.trackInventory)),
    isWeighable: r(b.isWeighable === undefined ? undefined : bool(b.isWeighable)),
    unit: oneOf(b.unit, ["unit", "kg", "g", "l", "m"], { name: "Unidad", fallback: partial ? undefined : "unit" }),
    status: oneOf(b.status, ["draft", "active", "archived"], { name: "Estado", fallback: partial ? undefined : "active" }),
    categoryId: b.categoryId ? id(b.categoryId, "categoryId") : null,
    mediaId: b.mediaId ? id(b.mediaId, "mediaId") : null,
    stock: num(b.stock, { name: "Existencia inicial", min: 0, max: 1e7 }) ?? 0,
    locationId: b.locationId ? id(b.locationId, "locationId") : null,
    seoTitle: str(b.seoTitle, { name: "Título SEO", max: 70 }),
    seoDescription: str(b.seoDescription, { name: "Descripción SEO", max: 170 }),
    channels: Array.isArray(b.channels) ? b.channels.filter((c) => typeof c === "string") : null,
  };
};

catalogRouter.post(
  "/products",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const p = readProduct(req.body ?? {});
    const created = await db.tx((tx) => createProduct(tx, req.auth.tenantId, req.auth.userId, p));
    res.status(201);
    return created;
  }),
);

catalogRouter.put(
  "/products/:id",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const pid = id(req.params.id);
    const cur = await db.one("SELECT p.id, v.id AS variant_id FROM dbo.products p JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_default = 1 WHERE p.id = @id AND p.deleted_at IS NULL", { id: pid });
    if (!cur) throw new HttpError(404, "Producto no encontrado", { code: "NOT_FOUND" });
    const b = req.body ?? {};
    const p = readProduct(b, { partial: true });
    let taxRateId;
    if (p.taxCode) {
      const t = await db.one("SELECT TOP 1 id FROM dbo.tax_rates WHERE code = @c AND (tenant_id = @tid OR tenant_id IS NULL) ORDER BY tenant_id DESC", { c: p.taxCode, tid: req.auth.tenantId });
      taxRateId = t?.id;
    }
    const slug = b.name !== undefined && b.regenerateSlug ? await uniqueProductSlug(db, p.name, pid) : null;
    await db.tx(async (tx) => {
      await tx.query(
        `UPDATE dbo.products SET
           name = COALESCE(@name, name), slug = COALESCE(@slug, slug),
           description = CASE WHEN @hasDesc = 1 THEN @desc ELSE description END,
           short_description = CASE WHEN @hasShort = 1 THEN @short ELSE short_description END,
           tax_rate_id = COALESCE(@tax, tax_rate_id), unit = COALESCE(@unit, unit),
           is_weighable = COALESCE(@weigh, is_weighable), track_inventory = COALESCE(@track, track_inventory),
           status = COALESCE(@status, status), primary_category_id = CASE WHEN @hasCat = 1 THEN @cat ELSE primary_category_id END,
           seo_title = CASE WHEN @hasSeo = 1 THEN @seoT ELSE seo_title END, seo_description = CASE WHEN @hasSeo = 1 THEN @seoD ELSE seo_description END
         WHERE id = @id`,
        {
          id: pid, name: p.name, slug, hasDesc: b.description !== undefined, desc: p.description, hasShort: b.shortDescription !== undefined, short: p.shortDescription,
          tax: taxRateId ?? null, unit: p.unit ?? null, weigh: p.isWeighable ?? null, track: p.trackInventory ?? null, status: p.status ?? null,
          hasCat: b.categoryId !== undefined, cat: p.categoryId, hasSeo: b.seoTitle !== undefined || b.seoDescription !== undefined, seoT: p.seoTitle, seoD: p.seoDescription,
        },
      );
      await tx.query(
        `UPDATE dbo.product_variants SET
           price = COALESCE(@price, price), sku = CASE WHEN @hasSku = 1 THEN @sku ELSE sku END, barcode = CASE WHEN @hasBar = 1 THEN @barcode ELSE barcode END,
           cost = CASE WHEN @hasCost = 1 THEN @cost ELSE cost END, compare_at_price = CASE WHEN @hasCmp = 1 THEN @cmp ELSE compare_at_price END
         WHERE id = @vid`,
        {
          vid: cur.variant_id, price: p.price == null ? money(null) : money(p.price), hasSku: b.sku !== undefined, sku: p.sku, hasBar: b.barcode !== undefined, barcode: p.barcode,
          hasCost: b.cost !== undefined, cost: money(p.cost), hasCmp: b.compareAtPrice !== undefined, cmp: money(p.compareAtPrice),
        },
      );
      if (b.mediaId) {
        await tx.query("DELETE FROM dbo.product_media WHERE product_id = @p; INSERT INTO dbo.product_media (tenant_id, product_id, media_id, sort_index) VALUES (@t, @p, @m, 0)", { p: pid, t: req.auth.tenantId, m: p.mediaId });
      }
    });
    return { ok: true };
  }),
);

/** Borrado lógico: hay ventas históricas que referencian el producto. */
catalogRouter.delete(
  "/products/:id",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    await db.query("UPDATE dbo.products SET deleted_at = SYSDATETIMEOFFSET(), status = N'archived' WHERE id = @id AND deleted_at IS NULL", { id: id(req.params.id) });
    return { ok: true };
  }),
);

// ---- categorías ------------------------------------------------------------------------------------------
catalogRouter.get(
  "/categories",
  tenantRoute(async (_req, _res, db) => ({
    items: (
      await db.query(
        `SELECT c.id, c.parent_id, c.name, c.slug, c.description, c.icon, c.sort_order, c.is_featured, c.is_visible,
                (SELECT COUNT(*) FROM dbo.products p WHERE p.primary_category_id = c.id AND p.deleted_at IS NULL) AS products
           FROM dbo.categories c ORDER BY c.sort_order, c.name`,
      )
    ).map((c) => ({ id: c.id, parentId: c.parent_id, name: c.name, slug: c.slug, description: c.description, icon: c.icon, sortOrder: c.sort_order, isFeatured: Boolean(c.is_featured), isVisible: Boolean(c.is_visible), products: c.products })),
  })),
);

catalogRouter.post(
  "/categories",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const name = str(req.body?.name, { name: "Nombre", required: true, min: 2, max: 255 });
    const base = slugify(name) || "categoria";
    let slug = base;
    for (let i = 2; await db.one("SELECT 1 AS x FROM dbo.categories WHERE slug = @s", { s: slug }); i += 1) slug = `${base}-${i}`;
    const cid = crypto.randomUUID();
    await db.query(
      "INSERT INTO dbo.categories (id, tenant_id, parent_id, name, slug, description, icon, is_featured) VALUES (@id, @t, @parent, @name, @slug, @desc, @icon, @feat)",
      {
        id: cid, t: req.auth.tenantId, parent: req.body?.parentId ? id(req.body.parentId, "parentId") : null, name, slug,
        desc: str(req.body?.description, { name: "Descripción", max: 2000 }), icon: str(req.body?.icon, { name: "Ícono", max: 50 }), feat: bool(req.body?.isFeatured),
      },
    );
    res.status(201);
    return { id: cid, slug };
  }),
);

catalogRouter.put(
  "/categories/:id",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    await db.query(
      `UPDATE dbo.categories SET name = COALESCE(@name, name), description = CASE WHEN @hd = 1 THEN @desc ELSE description END,
              is_visible = COALESCE(@vis, is_visible), is_featured = COALESCE(@feat, is_featured), sort_order = COALESCE(@sort, sort_order) WHERE id = @id`,
      {
        id: id(req.params.id), name: str(b.name, { name: "Nombre", min: 2, max: 255 }), hd: b.description !== undefined, desc: str(b.description, { name: "Descripción", max: 2000 }),
        vis: b.isVisible === undefined ? null : bool(b.isVisible), feat: b.isFeatured === undefined ? null : bool(b.isFeatured), sort: num(b.sortOrder, { name: "Orden", int: true }),
      },
    );
    return { ok: true };
  }),
);

catalogRouter.delete(
  "/categories/:id",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const cid = id(req.params.id);
    await db.query(
      "UPDATE dbo.products SET primary_category_id = NULL WHERE primary_category_id = @id; DELETE FROM dbo.product_categories WHERE category_id = @id; UPDATE dbo.categories SET parent_id = NULL WHERE parent_id = @id; DELETE FROM dbo.categories WHERE id = @id",
      { id: cid },
    );
    return { ok: true };
  }),
);

// ---- imágenes --------------------------------------------------------------------------------------------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

/** Sube una imagen (JPG/PNG/WebP), la reduce a 1600 px y la guarda como WebP. Devuelve media.id y la URL pública. */
catalogRouter.post("/media", canWrite, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) throw bad("Falta el archivo (campo «file»).");
    if (!/^image\/(jpeg|png|webp)$/.test(req.file.mimetype)) throw bad("Solo se aceptan imágenes JPG, PNG o WebP.");
    const image = sharp(req.file.buffer, { failOn: "error" }).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 });
    const { data, info } = await image.toBuffer({ resolveWithObject: true });
    const key = `${req.auth.tenantId}/${crypto.randomUUID()}.webp`;
    await fs.mkdir(path.join(PUBLIC_DIR, req.auth.tenantId), { recursive: true });
    await fs.writeFile(path.join(PUBLIC_DIR, key), data);
    const mid = crypto.randomUUID();
    await withTenant(req.auth.tenantId, (db) =>
      db.query(
        "INSERT INTO dbo.media (id, tenant_id, kind, storage_key, mime_type, width, height, size_bytes, alt_text) VALUES (@id, @t, N'image', @key, N'image/webp', @w, @h, @size, @alt)",
        { id: mid, t: req.auth.tenantId, key, w: info.width, h: info.height, size: data.length, alt: str(req.body?.alt, { name: "Texto alternativo", max: 255 }) },
      ),
    );
    res.status(201).json({ id: mid, url: mediaUrl(key), width: info.width, height: info.height });
  } catch (error) {
    next(error);
  }
});

catalogRouter.get(
  "/media",
  tenantRoute(async (_req, _res, db) => ({
    items: (await db.query("SELECT TOP 100 id, storage_key, width, height, alt_text, created_at FROM dbo.media WHERE kind = N'image' ORDER BY created_at DESC")).map((m) => ({
      id: m.id, url: mediaUrl(m.storage_key), width: m.width, height: m.height, alt: m.alt_text, createdAt: m.created_at,
    })),
  })),
);

export { mediaUrl };
