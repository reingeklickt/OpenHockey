import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { toNodeHandler } from "better-auth/node";
import express from "express";
import type { Auth } from "./auth";
import { APP_VERSION } from "./version";
import { EXERCISE_IMAGE_UPLOAD_MAX } from "@openhockey/shared";

const IMAGE_PATH = /^\/exercises\/[^/]+\/image$/;

/** App muss mit `bodyParser: false` erzeugt werden: Better Auth liest den Body selbst. */
export function setupApp(app: NestExpressApplication, auth: Auth, docs = true, origins?: string[]) {
  if (origins) {
    // Schreibende Aufrufe mit fremder Herkunft ablehnen (zusätzlich zu SameSite=Lax). Ohne Origin-Header (curl, Server-zu-Server) bleibt es erlaubt.
    app.getHttpAdapter().getInstance().use((req: express.Request, res: express.Response, next: express.NextFunction) => {
      const o = req.headers.origin;
      if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !o || origins.includes(o)) return next();
      res.status(403).json({ message: "Anfrage von fremder Herkunft abgelehnt.", statusCode: 403 });
    });
  }
  app.getHttpAdapter().getInstance().all("/api/auth/{*splat}", toNodeHandler(auth));
  const json = express.json();
  // M15 Teil C: Spielplan per CSV, gleiche Grenze wie der Spielerimport.
  const FIXTURE_IMPORT_PATH = /^\/teams\/[0-9a-f-]{36}\/games\/import$/;
  // M16: Testwerte per CSV (Vorschau und Übernehmen), die Web-App lässt ebenfalls Dateien bis 1 MB zu.
  const TEST_DAY_IMPORT_PATH = /^\/test-days\/[0-9a-f-]{36}\/import(\/preview)?$/;
  // Nur die CSV-Importe dürfen größere Bodys schicken (Datei bis 1 MB im JSON).
  const bigJson = express.json({ limit: "2mb" });
  // M13: Bild an einer Übung als rohe Bytes (Typ prüft sharp an den Bytes, nicht am Header).
  const image = express.raw({ type: () => true, limit: EXERCISE_IMAGE_UPLOAD_MAX });
  const isCsvImport = (path: string) => path.startsWith("/players/import") || FIXTURE_IMPORT_PATH.test(path) || TEST_DAY_IMPORT_PATH.test(path);
  const parserFor = (path: string) => (IMAGE_PATH.test(path) ? image : isCsvImport(path) ? bigJson : json);
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) =>
    parserFor(req.path)(req, res, (err?: any) => {
      // Express 5 lässt den Body ohne Inhalt (oder bei fremdem Content-Type) undefined, Express 4 setzte {}. So nennen die
      // Fehler wie vorher die fehlenden Felder statt nur „Pflichtfeld fehlt“ (QA v0.8.1 ISSUE-003).
      if (!err) { if (req.body === undefined) req.body = {}; return next(); }
      const tooLarge = err.type === "entity.too.large";
      if (!tooLarge && err.type !== "entity.parse.failed") { const st = Number(err.status ?? err.statusCode); if (st === 415) return void res.status(415).json({ message: "Bitte Eingaben prüfen.", details: ["Nicht unterstütztes Anfrageformat"], statusCode: 415 }); if (!(st >= 400 && st < 500)) return next(err); }
      res.status(tooLarge ? 413 : 400).json({ message: tooLarge ? (IMAGE_PATH.test(req.path) ? "Das Bild ist zu groß (höchstens 5 MB)." : "Die Anfrage ist zu groß.") : "Bitte Eingaben prüfen.", details: tooLarge ? [] : ["Kein gültiges JSON"], statusCode: tooLarge ? 413 : 400 });
    }));
  app.disable("x-powered-by");
  if (!docs) return app;
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("OpenHockey API").setVersion(APP_VERSION).build());
  SwaggerModule.setup("api/docs", app, doc);
  return app;
}
