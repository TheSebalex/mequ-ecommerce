// Tema, plantillas y páginas de la tienda. Las páginas se guardan como el JSON serializado de Craft.js
// (pages.draft_data = borrador; page_versions.components_data = versiones publicadas).
import crypto from "node:crypto";
import { instantiateTemplate } from "@ecom/storefront-blocks/templates";
import { normalizeTheme } from "@ecom/storefront-blocks/theme";
import { sanitizeTree } from "@ecom/storefront-blocks/tree";
import { HttpError } from "../db.js";
import { parseJson } from "../lib.js";
import { loadRatesSafe } from "./sales.js";
import { activeBlockMap, treeContext } from "./customBlocks.js";

/** Publica el borrador de una página: crea una versión nueva y la deja como vigente. */
export const publishPage = async (db, tenantId, pageId, userId = null) => {
  const page = await db.one("SELECT id, draft_data FROM dbo.pages WHERE id = @id", { id: pageId });
  if (!page) throw new HttpError(404, "Página no encontrada", { code: "NOT_FOUND" });
  const { tree } = sanitizeTree(page.draft_data, treeContext(await activeBlockMap(db)));
  const versionId = crypto.randomUUID();
  const next = await db.one("SELECT COALESCE(MAX(version), 0) + 1 AS v FROM dbo.page_versions WHERE page_id = @id", { id: pageId });
  await db.query(
    `INSERT INTO dbo.page_versions (id, tenant_id, page_id, version, components_data, created_by)
     VALUES (@vid, @tid, @pid, @v, @data, @uid);
     UPDATE dbo.pages SET published_version_id = @vid, status = N'published' WHERE id = @pid;`,
    { vid: versionId, tid: tenantId, pid: pageId, v: next.v, data: JSON.stringify(tree), uid: userId },
  );
  return { versionId, version: next.v };
};

/**
 * Aplica una plantilla base: crea (o reemplaza) el tema activo, fija el modo de la tienda y crea/actualiza las
 * páginas de la plantilla, ya publicadas. No toca páginas propias del comerciante que no estén en la plantilla.
 */
export const applyTemplate = async (db, { tenantId, templateKey, businessName, userId = null }) => {
  const inst = instantiateTemplate(templateKey, businessName);
  if (!inst) throw new HttpError(400, "Plantilla desconocida", { code: "VALIDATION" });

  const theme = normalizeTheme(inst.theme);
  const themeId = crypto.randomUUID();
  await db.query(
    `UPDATE dbo.themes SET is_active = 0 WHERE tenant_id = @tid AND is_active = 1;
     INSERT INTO dbo.themes (id, tenant_id, name, base_template, global_styles, is_active)
     VALUES (@id, @tid, @name, @base, @styles, 1);
     UPDATE dbo.storefront_settings SET mode = @mode WHERE tenant_id = @tid;`,
    { id: themeId, tid: tenantId, name: `Tema ${templateKey}`, base: templateKey, styles: JSON.stringify(theme), mode: inst.mode },
  );

  const pages = [];
  for (const p of inst.pages) {
    const { tree } = sanitizeTree(p.tree, treeContext(await activeBlockMap(db)));
    const existing = await db.one("SELECT id FROM dbo.pages WHERE tenant_id = @tid AND route_path = @route", { tid: tenantId, route: p.route });
    let pageId = existing?.id;
    if (pageId) {
      await db.query("UPDATE dbo.pages SET draft_data = @d, title = @title, theme_id = @theme, page_type = @type WHERE id = @id", {
        d: JSON.stringify(tree), title: p.title, theme: themeId, type: p.type, id: pageId,
      });
    } else {
      pageId = crypto.randomUUID();
      await db.query(
        `INSERT INTO dbo.pages (id, tenant_id, theme_id, page_type, title, route_path, draft_data)
         VALUES (@id, @tid, @theme, @type, @title, @route, @d)`,
        { id: pageId, tid: tenantId, theme: themeId, type: p.type, title: p.title, route: p.route, d: JSON.stringify(tree) },
      );
    }
    await publishPage(db, tenantId, pageId, userId);
    pages.push({ id: pageId, route: p.route });
  }
  return { templateKey, mode: inst.mode, themeId, pages };
};

/** Tema activo del comercio (con valores por defecto si aún no eligió plantilla). */
export const getActiveTheme = async (db) => {
  const row = await db.one("SELECT TOP 1 id, name, base_template, global_styles FROM dbo.themes WHERE is_active = 1");
  let styles = {};
  try {
    styles = JSON.parse(row?.global_styles ?? "{}");
  } catch {
    styles = {};
  }
  return { id: row?.id ?? null, name: row?.name ?? null, template: row?.base_template ?? null, styles: normalizeTheme(styles) };
};

/**
 * Paquete de datos que necesita el layout de la tienda (tema, ajustes, tasas, categorías, métodos de pago,
 * puntos de retiro). Lo usan la API pública (GET /public/store) y la vista previa del editor.
 */
export const buildStoreBundle = async (db, { tenantId, slug, settings }) => {
  const t = await db.one("SELECT trade_name, legal_name, phone, email, business_type FROM dbo.tenants WHERE id = @t", { t: tenantId });
  const theme = await getActiveTheme(db);
  const st = await db.one("SELECT pricing_currency, show_ves_prices FROM dbo.tenant_settings WHERE tenant_id = @t", { t: tenantId });
  const rates = await loadRatesSafe(db, tenantId, ["USD", "EUR"]);
  const categories = await db.query("SELECT id, name, slug, icon, is_featured FROM dbo.categories WHERE is_visible = 1 ORDER BY sort_order, name");
  const methods = await db.query("SELECT id, name, method_type, currency, requires_reference, requires_proof, account_details FROM dbo.payment_methods WHERE is_active = 1 AND available_online = 1 ORDER BY sort_index");
  const pickups = await db.query("SELECT id, name, address, city, phone, pickup_ready_minutes FROM dbo.locations WHERE is_active = 1 AND is_pickup_point = 1");
  const s = settings;
  return {
    tenant: { slug, name: t.trade_name, phone: t.phone, email: t.email, businessType: t.business_type },
    theme: theme.styles, templateKey: theme.template,
    settings: { mode: s.mode, slogan: s.slogan, whatsappNumber: s.whatsapp_number, whatsappButton: Boolean(s.whatsapp_button), socialLinks: parseJson(s.social_links, {}), seoTitle: s.default_seo_title, seoDescription: s.default_seo_description, analytics: parseJson(s.analytics, {}), robotsTxt: s.robots_txt },
    currency: st.pricing_currency, showVes: Boolean(st.show_ves_prices), rates,
    categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug, icon: c.icon, featured: Boolean(c.is_featured) })),
    paymentMethods: methods.map((m) => ({ id: m.id, name: m.name, type: m.method_type, currency: m.currency, requiresReference: Boolean(m.requires_reference), details: parseJson(m.account_details, {}) })),
    pickupPoints: pickups.map((p) => ({ id: p.id, name: p.name, address: p.address, city: p.city, phone: p.phone, readyMinutes: p.pickup_ready_minutes })),
  };
};
