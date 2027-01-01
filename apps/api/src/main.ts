import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { appModule } from "./app.module";
import { allowedOrigins, loadConfig } from "./config";
import { announceFirstRun } from "./first-run.controller";
import { endSwitchedSessions } from "./role-switch.controller";
import { setupApp } from "./setup";

const config = loadConfig(); // bricht mit klarer Meldung ab, z. B. wenn APP_SECRET fehlt
if (config.NODE_ENV === "production" && !config.TRUSTED_PROXIES) console.warn("Hinweis: TRUSTED_PROXIES ist leer. Die Ratenbegrenzung der Anmeldung zählt dann für alle Nutzer gemeinsam, wenn ein Proxy davor sitzt.");
if (config.NODE_ENV === "production" && (!config.IMPRINT_URL || !config.PRIVACY_URL)) console.warn("Hinweis: IMPRINT_URL oder PRIVACY_URL ist leer. Für den Betrieb mit einem echten Verein braucht die App Links zu Impressum und Datenschutzerklärung (siehe docs/Betrieb.md).");
const { module, auth, db } = appModule(config);
if (config.TEST_ROLE_SWITCH) console.warn("Achtung: TEST_ROLE_SWITCH=1. Admins können ohne Passwort in die Konten ihres Vereins wechseln. Nur für Testsysteme mit erfundenen Daten.");
else await endSwitchedSessions(db); // Schalter wieder aus: übrige Wechsel gelten nicht weiter
const app = setupApp(await NestFactory.create<NestExpressApplication>(module, { bodyParser: false }), auth, config.NODE_ENV !== "production" || config.ENABLE_API_DOCS === "1", allowedOrigins(config.WEB_URL));
// M8: Bei `docker compose stop` (SIGTERM) Takte sauber beenden statt hart nach 10 s abgebrochen zu werden.
app.enableShutdownHooks();
await app.listen(config.PORT, "0.0.0.0");
console.log(`API läuft auf Port ${config.PORT}, Doku unter /api/docs (nur wenn aktiviert)`);
void announceFirstRun(db, config);
