// Módulo de comercio unificado (POS + tienda online + facturación) — API v2, montada en `/v2`.
// Usa su propia base de datos (COMMERCE_POS, ver database/) y su propia sesión; no toca las tablas del
// sistema de menús, que sigue funcionando igual en el resto de api.js.
//
//   /v2/auth/*          registro, login, /me                          (público / sesión)
//   /v2/plans           planes y precios                              (público)
//   /v2/templates       las 4 plantillas base                         (público)
//   /v2/onboarding/*    recorrido obligatorio posterior al registro   (sesión)
//   /v2/billing/*       suscripción y pagos                           (sesión; sin compuerta de suscripción)
//   /v2/public/*        API de la tienda pública                      (sin sesión; la consume el storefront SSR)
//   /v2/catalog, /inventory, /orders, /storefront, /pos, /domains, /admin   (sesión + recorrido completo + suscripción)
import express, { Router } from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { requireAuth } from "./auth.js";
import { requireOnboarded, requireSubscription } from "./guards.js";
import { errorHandler } from "./lib.js";
import { adminRouter } from "./routes/admin.routes.js";
import { authRouter } from "./routes/auth.routes.js";
import { billingRouter, publicPlansRouter } from "./routes/billing.routes.js";
import { catalogRouter } from "./routes/catalog.routes.js";
import { domainsRouter } from "./routes/domains.routes.js";
import { inventoryRouter } from "./routes/inventory.routes.js";
import { onboardingRouter, publicTemplatesRouter } from "./routes/onboarding.routes.js";
import { ordersRouter } from "./routes/orders.routes.js";
import { posRouter } from "./routes/pos.routes.js";
import { publicRouter } from "./routes/public.routes.js";
import { storefrontRouter } from "./routes/storefront.routes.js";

export { startCommerceCrons } from "./crons.js";
export { closePools } from "./db.js";

export const createCommerceRouter = () => {
  const r = Router();
  r.use(helmet());
  r.use(cookieParser());
  // El editor guarda árboles de página completos: límite mayor que el global de api.js (100 kb).
  r.use(express.json({ limit: "2mb" }));
  r.use(rateLimit({ windowMs: 60_000, max: Number(process.env.COMMERCE_RATE_LIMIT_PER_MIN) || 600, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiadas solicitudes.", code: "RATE_LIMIT" } }));

  r.get("/health", (_req, res) => res.json({ ok: true, module: "commerce" }));
  r.use("/auth", authRouter);
  r.use("/plans", publicPlansRouter);
  r.use("/templates", publicTemplatesRouter);
  r.use("/public", publicRouter);
  r.use("/onboarding", onboardingRouter);
  r.use("/billing", billingRouter);

  // Panel y POS: sesión → recorrido de registro completo → suscripción vigente.
  const app = [requireAuth, requireOnboarded, requireSubscription];
  r.use("/catalog", ...app, catalogRouter);
  r.use("/inventory", ...app, inventoryRouter);
  r.use("/orders", ...app, ordersRouter);
  r.use("/storefront", ...app, storefrontRouter);
  r.use("/pos", ...app, posRouter);
  r.use("/domains", domainsRouter); // aplica sus propias compuertas
  r.use("/admin", ...app, adminRouter);

  r.use((_req, res) => res.status(404).json({ error: "Ruta no encontrada", code: "NOT_FOUND" }));
  r.use(errorHandler);
  return r;
};

export const commerceRouter = createCommerceRouter();
