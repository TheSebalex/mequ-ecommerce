// Servidor de la plataforma de comercio (POS + tienda online + facturación). Monta la API v2 en `/v2`, sirve las
// imágenes subidas y arranca las tareas programadas. Ver commerce/index.js para el mapa de rutas.
import dotenv from "dotenv";
dotenv.config();

import express from "express";
import cors from "cors";
import morgan from "morgan";
import { commerceRouter, startCommerceCrons } from "./commerce/index.js";
import { buildCorsPolicy } from "./commerce/cors.js";

const app = express();
const PORT = process.env.PORT || 3000;

// Detrás de nginx/Cloudflare: confiar en un salto de proxy para ver la IP real (límites de velocidad).
app.set("trust proxy", 1);

const { corsOptions, originGuard } = buildCorsPolicy();
app.use(cors(corsOptions));
app.use(originGuard);
app.use(morgan("dev"));

// Imágenes subidas (catálogo y editor): /public/commerce/<comercio>/<archivo>.webp
app.use("/public", express.static("./public", { setHeaders: (res) => res.setHeader("cross-origin-resource-policy", "cross-origin") }));

app.get("/health", (_req, res) => res.json({ ok: true }));
app.use("/v2", commerceRouter);

app.listen(PORT, () => {
  console.log(`API de comercio en el puerto ${PORT}`);
  startCommerceCrons();
});
