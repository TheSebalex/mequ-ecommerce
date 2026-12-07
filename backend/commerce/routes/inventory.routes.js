// Inventario multi-sede: sedes, existencias por sede (con "incoming"), ajustes, traslados y conteos.
import crypto from "node:crypto";
import { Router } from "express";
import { requirePermission } from "../auth.js";
import { HttpError } from "../db.js";
import { bad, bool, id, num, oneOf, str, tenantRoute } from "../lib.js";
import { getSubscriptionState, limitOf } from "../services/subscription.js";

export const inventoryRouter = Router();
const canWrite = requirePermission("inventory.write");

const locationDto = (l) => ({
  id: l.id, code: l.code, name: l.name, kind: l.kind, address: l.address, city: l.city, state: l.state, phone: l.phone,
  latitude: l.latitude == null ? null : Number(l.latitude), longitude: l.longitude == null ? null : Number(l.longitude),
  sellsInPerson: Boolean(l.sells_in_person), fulfillsOnline: Boolean(l.fulfills_online), shipsOrders: Boolean(l.ships_orders),
  localDelivery: Boolean(l.local_delivery), isPickupPoint: Boolean(l.is_pickup_point), pickupReadyMinutes: l.pickup_ready_minutes,
  routingPriority: l.routing_priority, isActive: Boolean(l.is_active),
});

inventoryRouter.get("/locations", tenantRoute(async (_req, _res, db) => ({ items: (await db.query("SELECT * FROM dbo.locations ORDER BY routing_priority, name")).map(locationDto) })));

const readLocation = (b) => ({
  name: str(b.name, { name: "Nombre", required: true, min: 2, max: 255 }),
  code: str(b.code, { name: "Código", max: 20 }),
  kind: oneOf(b.kind, ["store", "warehouse", "virtual"], { name: "Tipo", fallback: "store" }),
  address: str(b.address, { name: "Dirección", max: 500 }), city: str(b.city, { name: "Ciudad", max: 100 }), state: str(b.state, { name: "Estado", max: 100 }),
  phone: str(b.phone, { name: "Teléfono", max: 50 }),
  lat: num(b.latitude, { name: "Latitud", min: -90, max: 90 }), lng: num(b.longitude, { name: "Longitud", min: -180, max: 180 }),
  pos: bool(b.sellsInPerson, true), online: bool(b.fulfillsOnline, true), ships: bool(b.shipsOrders, true), delivery: bool(b.localDelivery, false),
  pickup: bool(b.isPickupPoint, true), priority: num(b.routingPriority, { name: "Prioridad", min: 1, max: 1000, int: true }) ?? 100,
  active: bool(b.isActive, true),
});

inventoryRouter.post(
  "/locations",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const sub = await getSubscriptionState(db, req.auth.tenantId);
    const count = (await db.one("SELECT COUNT(*) AS n FROM dbo.locations WHERE is_active = 1")).n;
    if (count >= limitOf(sub.features, "max_locations")) {
      throw new HttpError(403, `Tu plan permite ${sub.features.max_locations} sede(s). Actualiza tu plan para agregar más.`, { code: "FEATURE_NOT_IN_PLAN", details: { feature: "max_locations" } });
    }
    const l = readLocation(req.body ?? {});
    const lid = crypto.randomUUID();
    await db.query(
      `INSERT INTO dbo.locations (id, tenant_id, code, name, kind, address, city, state, phone, latitude, longitude, sells_in_person, fulfills_online,
                                  ships_orders, local_delivery, is_pickup_point, routing_priority, is_active)
       VALUES (@id, @t, @code, @name, @kind, @addr, @city, @state, @phone, @lat, @lng, @pos, @online, @ships, @delivery, @pickup, @priority, @active)`,
      { id: lid, t: req.auth.tenantId, ...l, addr: l.address },
    );
    res.status(201);
    return { id: lid };
  }),
);

inventoryRouter.put(
  "/locations/:id",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const l = readLocation(req.body ?? {});
    await db.query(
      `UPDATE dbo.locations SET code = @code, name = @name, kind = @kind, address = @addr, city = @city, state = @state, phone = @phone, latitude = @lat, longitude = @lng,
              sells_in_person = @pos, fulfills_online = @online, ships_orders = @ships, local_delivery = @delivery, is_pickup_point = @pickup,
              routing_priority = @priority, is_active = @active WHERE id = @id`,
      { id: id(req.params.id), ...l, addr: l.address },
    );
    return { ok: true };
  }),
);

/** Existencias por sede con comprometido, no vendible y en camino (v_inventory). */
inventoryRouter.get(
  "/levels",
  tenantRoute(async (req, _res, db) => {
    const q = str(req.query.q, { name: "Búsqueda", max: 100 });
    const locationId = req.query.locationId ? id(req.query.locationId, "locationId") : null;
    const lowOnly = bool(req.query.lowStock);
    const limit = num(req.query.limit, { name: "limit", min: 1, max: 500, int: true }) ?? 100;
    const offset = num(req.query.offset, { name: "offset", min: 0, int: true }) ?? 0;
    const rows = await db.query(
      `SELECT * FROM dbo.v_inventory WHERE (@loc IS NULL OR location_id = @loc) AND (@low = 0 OR needs_reorder = 1)
          AND (@q IS NULL OR product LIKE N'%' + @q + N'%' OR sku LIKE N'%' + @q + N'%')
        ORDER BY product OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      { loc: locationId, low: lowOnly, q, limit, offset },
    );
    return {
      items: rows.map((r) => ({
        locationId: r.location_id, location: r.location, variantId: r.variant_id, sku: r.sku, product: r.product, onHand: Number(r.on_hand), available: Number(r.available),
        committed: Number(r.committed), unavailable: Number(r.unavailable), incoming: Number(r.incoming), minQty: r.min_qty == null ? null : Number(r.min_qty), needsReorder: Boolean(r.needs_reorder),
      })),
      limit,
      offset,
    };
  }),
);

/** Ajuste manual del kardex: cantidad con signo (+ entra, − sale). */
inventoryRouter.post(
  "/adjust",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const b = req.body ?? {};
    const quantity = num(b.quantity, { name: "Cantidad", required: true, min: -1e7, max: 1e7 });
    if (quantity === 0) throw bad("La cantidad no puede ser 0");
    const type = oneOf(b.type, ["adjustment", "purchase", "waste", "initial"], { name: "Tipo", fallback: "adjustment" });
    const variantId = id(b.variantId, "variantId");
    const locationId = id(b.locationId, "locationId");
    if (quantity < 0) {
      const lvl = await db.one("SELECT available FROM dbo.inventory_levels WHERE variant_id = @v AND location_id = @l", { v: variantId, l: locationId });
      const settings = await db.one("SELECT allow_sales_without_stock FROM dbo.tenant_settings WHERE tenant_id = @t", { t: req.auth.tenantId });
      if (!settings.allow_sales_without_stock && (lvl?.available ?? 0) + quantity < 0) throw new HttpError(422, "No hay existencia suficiente para esa salida.", { code: "BUSINESS_RULE" });
    }
    await db.query(
      `INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity, unit_cost, reason, created_by)
       VALUES (@t, @v, @l, @type, @q, @cost, @reason, @u)`,
      { t: req.auth.tenantId, v: variantId, l: locationId, type, q: quantity, cost: b.unitCost == null ? null : Number(b.unitCost), reason: str(b.reason, { name: "Motivo", max: 255 }), u: req.auth.userId },
    );
    res.status(201);
    return { ok: true };
  }),
);

inventoryRouter.get(
  "/movements",
  tenantRoute(async (req, _res, db) => {
    const variantId = req.query.variantId ? id(req.query.variantId, "variantId") : null;
    const rows = await db.query(
      `SELECT TOP 100 m.id, m.created_at, m.movement_type, m.quantity, m.reason, l.name AS location, p.name AS product, v.sku
         FROM dbo.inventory_movements m JOIN dbo.locations l ON l.id = m.location_id JOIN dbo.product_variants v ON v.id = m.variant_id JOIN dbo.products p ON p.id = v.product_id
        WHERE (@v IS NULL OR m.variant_id = @v) ORDER BY m.id DESC`,
      { v: variantId },
    );
    return { items: rows.map((r) => ({ id: Number(r.id), createdAt: r.created_at, type: r.movement_type, quantity: Number(r.quantity), reason: r.reason, location: r.location, product: r.product, sku: r.sku })) };
  }),
);

// ---- traslados -------------------------------------------------------------------------------------------
inventoryRouter.post(
  "/transfers",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const b = req.body ?? {};
    const lines = Array.isArray(b.lines) ? b.lines : [];
    if (!lines.length) throw bad("Agrega al menos una línea al traslado");
    const origin = id(b.originId, "originId");
    const destination = id(b.destinationId, "destinationId");
    if (origin === destination) throw bad("El origen y el destino deben ser distintos");
    const tid = crypto.randomUUID();
    await db.tx(async (tx) => {
      // Dentro de la transacción: si algo falla el correlativo se revierte (sin huecos).
      const number = (await tx.proc("dbo.usp_next_document_number", { tenant: req.auth.tenantId, type: "transfer", series: "A" }, { n: "bigint" })).n;
      await tx.query(
        "INSERT INTO dbo.stock_transfers (id, tenant_id, number, origin_id, destination_id, reason, created_by) VALUES (@id, @t, @num, @o, @d, @reason, @u)",
        { id: tid, t: req.auth.tenantId, num: `TR-${String(number).padStart(5, "0")}`, o: origin, d: destination, reason: oneOf(b.reason, ["replenishment", "pickup_order", "rebalance", "return_to_warehouse"], { name: "Motivo", fallback: "replenishment" }), u: req.auth.userId },
      );
      for (const l of lines) {
        await tx.query("INSERT INTO dbo.stock_transfer_lines (tenant_id, transfer_id, variant_id, quantity) VALUES (@t, @tr, @v, @q)", {
          t: req.auth.tenantId, tr: tid, v: id(l.variantId, "variantId"), q: num(l.quantity, { name: "Cantidad", required: true, min: 0.001, max: 1e7 }),
        });
      }
    });
    res.status(201);
    return { id: tid };
  }),
);

inventoryRouter.get(
  "/transfers",
  tenantRoute(async (_req, _res, db) => ({
    items: await db.query(
      `SELECT TOP 100 t.id, t.number, t.status, t.reason, o.name AS origin, d.name AS destination, t.shipped_at, t.received_at, t.created_at,
              (SELECT COUNT(*) FROM dbo.stock_transfer_lines l WHERE l.transfer_id = t.id) AS lines
         FROM dbo.stock_transfers t JOIN dbo.locations o ON o.id = t.origin_id JOIN dbo.locations d ON d.id = t.destination_id ORDER BY t.created_at DESC`,
    ),
  })),
);

inventoryRouter.post("/transfers/:id/ship", canWrite, tenantRoute(async (req, _res, db) => (await db.proc("dbo.usp_ship_transfer", { transfer: id(req.params.id), actor: req.auth.userId }), { ok: true })));
inventoryRouter.post("/transfers/:id/receive", canWrite, tenantRoute(async (req, _res, db) => (await db.proc("dbo.usp_receive_transfer", { transfer: id(req.params.id), actor: req.auth.userId }), { ok: true })));

// ---- conteos ---------------------------------------------------------------------------------------------
inventoryRouter.post(
  "/counts",
  canWrite,
  tenantRoute(async (req, res, db) => {
    const locationId = id(req.body?.locationId, "locationId");
    const cid = crypto.randomUUID();
    await db.tx(async (tx) => {
      await tx.query("INSERT INTO dbo.inventory_counts (id, tenant_id, location_id, scope, created_by) VALUES (@id, @t, @l, @scope, @u)", {
        id: cid, t: req.auth.tenantId, l: locationId, scope: str(req.body?.scope, { name: "Alcance", max: 100 }), u: req.auth.userId,
      });
      await tx.query(
        `INSERT INTO dbo.inventory_count_lines (tenant_id, count_id, variant_id, expected)
         SELECT @t, @id, il.variant_id, il.on_hand FROM dbo.inventory_levels il WHERE il.location_id = @l`,
        { t: req.auth.tenantId, id: cid, l: locationId },
      );
    });
    res.status(201);
    return { id: cid };
  }),
);

inventoryRouter.get(
  "/counts/:id",
  tenantRoute(async (req, _res, db) => ({
    lines: await db.query(
      `SELECT cl.id, cl.variant_id, p.name AS product, v.sku, cl.expected, cl.counted FROM dbo.inventory_count_lines cl
         JOIN dbo.product_variants v ON v.id = cl.variant_id JOIN dbo.products p ON p.id = v.product_id WHERE cl.count_id = @id ORDER BY p.name`,
      { id: id(req.params.id) },
    ),
  })),
);

inventoryRouter.put(
  "/counts/:id/lines",
  canWrite,
  tenantRoute(async (req, _res, db) => {
    const cid = id(req.params.id);
    for (const l of Array.isArray(req.body?.lines) ? req.body.lines : []) {
      await db.query("UPDATE dbo.inventory_count_lines SET counted = @c WHERE count_id = @id AND variant_id = @v", {
        c: num(l.counted, { name: "Contado", min: 0, max: 1e7 }), id: cid, v: id(l.variantId, "variantId"),
      });
    }
    return { ok: true };
  }),
);

inventoryRouter.post("/counts/:id/apply", canWrite, tenantRoute(async (req, _res, db) => ({ adjustments: (await db.proc("dbo.usp_apply_inventory_count", { count: id(req.params.id), actor: req.auth.userId }, { n: "int" })).n })));
