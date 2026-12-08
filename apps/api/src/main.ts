import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const config = loadConfig(); // bricht mit klarer Meldung ab, z. B. wenn APP_SECRET fehlt
const app = setupApp(await NestFactory.create(appModule(config)));
await app.listen(config.PORT, "0.0.0.0");
console.log(`API läuft auf Port ${config.PORT}, Doku unter /api/docs`);
