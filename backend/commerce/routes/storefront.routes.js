// Gestión de la tienda online: plantilla, tema, ajustes y páginas (editor Craft.js).
import crypto from "node:crypto";
import { Router } from "express";
import { templateCatalog } from "@ecom/storefront-blocks/templates";
import { normalizeTheme } from "@ecom/storefront-blocks/theme";
import { sanitizeBlockDef } from "@ecom/storefront-blocks/blockdef";
import { emptyTree, sanitizeTree } from "@ecom/storefront-blocks/tree";
import { requirePermission } from "../auth.js";
import { HttpError } from "../db.js";
import { bad, bool, oneOf, parseJson, str, tenantRoute } from "../lib.js";
import { applyTemplate, buildStoreBundle, getActiveTheme, publishPage } from "../services/storefront.js";
import { activeBlockMap, deleteBlock, listBlocks, resolveTreeBlockData, saveBlock, treeContext } from "../services/customBlocks.js";
import { mediaUrl } from "./catalog.routes.js";

export const storefrontRouter = Router();
const canEdit = requirePermission("storefront.write");

const pageRow = (p) => ({
  id: p.id, title: p.title, routePath: p.route_path, type: p.page_type, status: p.status, publishedVersionId: p.published_version_id,
  seoTitle: p.seo_title, seoDescription: p.seo_description, canonicalUrl: p.canonical_url, noindex: Boolean(p.noindex), updatedAt: p.updated_at,
});

storefrontRouter.get(
  "/",
  tenantRoute(async (req, _res, db) => {
    const settings = await db.one("SELECT * FROM dbo.storefront_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
    const pages = await db.query("SELECT id, title, route_path, page_type, status, published_version_id, seo_title, seo_description, canonical_url, noindex, updated_at FROM dbo.pages ORDER BY route_path");
    return {
      templates: templateCatalog(),
      theme: await getActiveTheme(db),
      settings: {
        mode: settings.mode, slogan: settings.slogan, headerText: settings.header_text, whatsappNumber: settings.whatsapp_number,
        whatsappButton: Boolean(settings.whatsapp_button), socialLinks: parseJson(settings.social_links, {}),
        defaultSeoTitle: settings.default_seo_title, defaultSeoDescription: settings.default_seo_description,
        analytics: parseJson(settings.analytics, {}), isPublished: Boolean(settings.is_published),
      },
      pages: pages.map(pageRow),
    };
  }),
);

/** Cambia de plantilla: reemplaza tema y páginas de la plantilla (las páginas propias se conservan). */
storefrontRouter.post(
  "/template",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const key = str(req.body?.templateKey, { name: "Plantilla", required: true, max: 40 });
    const t = await db.one("SELECT trade_name FROM dbo.tenants WHERE id = @id", { id: req.auth.tenantId });
    return applyTemplate(db, { tenantId: req.auth.tenantId, templateKey: key, businessName: t.trade_name, userId: req.auth.userId });
  }),
);

storefrontRouter.put(
  "/theme",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const styles = normalizeTheme(req.body?.theme ?? {});
    const active = await db.one("SELECT id FROM dbo.themes WHERE is_active = 1");
    if (active) await db.query("UPDATE dbo.themes SET global_styles = @s WHERE id = @id", { s: JSON.stringify(styles), id: active.id });
    else await db.query("INSERT INTO dbo.themes (tenant_id, name, base_template, global_styles, is_active) VALUES (@t, N'Mi tema', N'default', @s, 1)", { t: req.auth.tenantId, s: JSON.stringify(styles) });
    return { theme: await getActiveTheme(db) };
  }),
);

storefrontRouter.put(
  "/settings",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const social = {};
    for (const k of ["facebook", "instagram", "tiktok", "x", "youtube"]) {
      const v = str(b.socialLinks?.[k], { name: k, max: 300 });
      if (v && /^https?:\/\//i.test(v)) social[k] = v;
    }
    await db.query(
      `UPDATE dbo.storefront_settings SET
         mode = COALESCE(@mode, mode), slogan = @slogan, header_text = @header, whatsapp_number = @wa, whatsapp_button = @waBtn,
         social_links = @social, default_seo_title = @seoT, default_seo_description = @seoD, is_published = @pub
       WHERE tenant_id = @t`,
      {
        t: req.auth.tenantId, mode: oneOf(b.mode, ["portfolio", "catalog", "ecommerce"], { name: "Modo" }),
        slogan: str(b.slogan, { name: "Eslogan", max: 255 }), header: str(b.headerText, { name: "Texto del encabezado", max: 255 }),
        wa: str(b.whatsappNumber, { name: "WhatsApp", max: 20, pattern: /^\+?\d{7,15}$/, patternMessage: "WhatsApp: solo dígitos, con código de país (ej. 584141234567)" }),
        waBtn: bool(b.whatsappButton, true), social: JSON.stringify(social),
        seoT: str(b.defaultSeoTitle, { name: "Título SEO", max: 70 }), seoD: str(b.defaultSeoDescription, { name: "Descripción SEO", max: 170 }),
        pub: bool(b.isPublished, true),
      },
    );
    return { ok: true };
  }),
);

/** Datos de ejemplo para el editor: el mismo paquete de la tienda pública + los productos publicados. */
storefrontRouter.get(
  "/preview",
  tenantRoute(async (req, _res, db) => {
    const settings = await db.one("SELECT * FROM dbo.storefront_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
    const slug = (await db.one("SELECT slug FROM dbo.tenants WHERE id = @t", { t: req.auth.tenantId })).slug;
    const store = await buildStoreBundle(db, { tenantId: req.auth.tenantId, slug, settings });
    const rows = await db.query(
      `SELECT TOP 24 c.product_id, c.variant_id, c.slug, c.name, c.price, c.price_ves, c.pricing_currency, c.available,
              (SELECT TOP 1 m.storage_key FROM dbo.product_media pm JOIN dbo.media m ON m.id = pm.media_id WHERE pm.product_id = c.product_id ORDER BY pm.sort_index) AS image_key
         FROM dbo.v_channel_catalog c WHERE c.channel = N'online_store' ORDER BY c.name`,
    );
    const products = rows.map((p) => ({ id: p.product_id, variantId: p.variant_id, slug: p.slug, name: p.name, price: Number(p.price), priceVes: p.price_ves == null ? null : Number(p.price_ves), currency: p.pricing_currency, available: p.available == null ? null : Number(p.available), imageUrl: p.image_key ? mediaUrl(p.image_key) : null }));
    return { store, products };
  }),
);

// ---- páginas ---------------------------------------------------------------------------------------------
storefrontRouter.get(
  "/pages/:id",
  tenantRoute(async (req, _res, db) => {
    const p = await db.one("SELECT * FROM dbo.pages WHERE id = @id", { id: req.params.id });
    if (!p) throw new HttpError(404, "Página no encontrada", { code: "NOT_FOUND" });
    const versions = await db.query("SELECT TOP 20 id, version, created_at FROM dbo.page_versions WHERE page_id = @id ORDER BY version DESC", { id: p.id });
    return { page: pageRow(p), tree: parseJson(p.draft_data, emptyTree()), versions, theme: await getActiveTheme(db) };
  }),
);

storefrontRouter.post(
  "/pages",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const title = str(req.body?.title, { name: "Título", required: true, min: 2, max: 255 });
    let route = str(req.body?.routePath, { name: "Ruta", required: true, max: 255 });
    route = `/${route.replace(/^\/+/, "").toLowerCase().replace(/[^a-z0-9/_-]+/g, "-").replace(/\/+$/, "")}`;
    if (route === "/" || /^\/(productos|producto|categoria|carrito|checkout|api|_next)(\/|$)/.test(route)) throw bad("Esa ruta está reservada por la tienda.");
    const id = crypto.randomUUID();
    const theme = await getActiveTheme(db);
    await db.query(
      `INSERT INTO dbo.pages (id, tenant_id, theme_id, page_type, title, route_path, draft_data)
       VALUES (@id, @t, @theme, @type, @title, @route, @d)`,
      { id, t: req.auth.tenantId, theme: theme.id, type: oneOf(req.body?.pageType, ["custom", "landing", "legal", "blog"], { name: "Tipo", fallback: "custom" }), title, route, d: JSON.stringify(emptyTree()) },
    );
    return { id, routePath: route };
  }),
);

/** Guarda el borrador del editor. El árbol se sanea en el servidor (bloques y propiedades conocidos, URLs seguras). */
storefrontRouter.put(
  "/pages/:id",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const b = req.body ?? {};
    const existing = await db.one("SELECT id FROM dbo.pages WHERE id = @id", { id: req.params.id });
    if (!existing) throw new HttpError(404, "Página no encontrada", { code: "NOT_FOUND" });
    let tree = null;
    let warnings = [];
    if (b.tree !== undefined) {
      const clean = sanitizeTree(b.tree, treeContext(await activeBlockMap(db)));
      tree = JSON.stringify(clean.tree);
      warnings = clean.errors;
    }
    await db.query(
      `UPDATE dbo.pages SET title = COALESCE(@title, title), draft_data = COALESCE(@tree, draft_data),
              seo_title = @seoT, seo_description = @seoD, canonical_url = @canon, noindex = @noindex WHERE id = @id`,
      {
        id: req.params.id, title: str(b.title, { name: "Título", min: 2, max: 255 }), tree,
        seoT: str(b.seoTitle, { name: "Título SEO", max: 70 }), seoD: str(b.seoDescription, { name: "Descripción SEO", max: 170 }),
        canon: str(b.canonicalUrl, { name: "URL canónica", max: 500 }), noindex: bool(b.noindex),
      },
    );
    return { ok: true, warnings };
  }),
);

storefrontRouter.post(
  "/pages/:id/publish",
  canEdit,
  tenantRoute(async (req, _res, db) => publishPage(db, req.auth.tenantId, req.params.id, req.auth.userId)),
);

storefrontRouter.post(
  "/pages/:id/restore/:versionId",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const v = await db.one("SELECT components_data FROM dbo.page_versions WHERE id = @v AND page_id = @p", { v: req.params.versionId, p: req.params.id });
    if (!v) throw new HttpError(404, "Versión no encontrada", { code: "NOT_FOUND" });
    await db.query("UPDATE dbo.pages SET draft_data = @d WHERE id = @id", { d: v.components_data, id: req.params.id });
    return { ok: true };
  }),
);

storefrontRouter.delete(
  "/pages/:id",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const p = await db.one("SELECT route_path FROM dbo.pages WHERE id = @id", { id: req.params.id });
    if (!p) throw new HttpError(404, "Página no encontrada", { code: "NOT_FOUND" });
    if (p.route_path === "/") throw new HttpError(422, "La página de inicio no se puede eliminar.", { code: "BUSINESS_RULE" });
    await db.query("UPDATE dbo.pages SET published_version_id = NULL WHERE id = @id; DELETE FROM dbo.page_versions WHERE page_id = @id; DELETE FROM dbo.pages WHERE id = @id", { id: req.params.id });
    return { ok: true };
  }),
);


// ---- bloques propios y personalizaciones de bloques predeterminados -------------------------------------------
storefrontRouter.get("/blocks", tenantRoute(async (_req, _res, db) => ({ items: await listBlocks(db) })));

/** Vista previa: ejecuta las consultas de una definición EN BORRADOR (sin guardarla) y devuelve las filas. */
storefrontRouter.post(
  "/blocks/run",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    const { def, errors } = sanitizeBlockDef(req.body?.definition, { kind: req.body?.kind === "override" ? "override" : "custom" });
    const tree = { n1: { type: { resolvedName: "Custom" }, props: { block: "preview", values: req.body?.values ?? {} } } };
    const results = await resolveTreeBlockData(db, tree, { preview: { kind: "custom", def } }, { props: {}, url: req.body?.url ?? {}, mediaUrl });
    return { definition: def, warnings: errors, results: results.n1 ?? {} };
  }),
);

storefrontRouter.put("/blocks/:key", canEdit, tenantRoute(async (req, _res, db) => saveBlock(db, req.auth.tenantId, req.auth.userId, String(req.params.key), req.body)));

storefrontRouter.delete(
  "/blocks/:key",
  canEdit,
  tenantRoute(async (req, _res, db) => {
    await deleteBlock(db, String(req.params.key));
    return { ok: true };
  }),
);
