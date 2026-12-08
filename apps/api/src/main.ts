import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const config = loadConfig(); // bricht mit klarer Meldung ab, z. B. wenn APP_SECRET fehlt
const { module, auth } = appModule(config);
const app = setupApp(await NestFactory.create<NestExpressApplication>(module, { bodyParser: false }), auth, config.NODE_ENV !== "production" || config.ENABLE_API_DOCS === "1");
await app.listen(config.PORT, "0.0.0.0");
console.log(`API läuft auf Port ${config.PORT}, Doku unter /api/docs (nur wenn aktiviert)`);
