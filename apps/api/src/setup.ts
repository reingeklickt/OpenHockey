import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { toNodeHandler } from "better-auth/node";
import express from "express";
import type { Auth } from "./auth";
import { APP_VERSION } from "./app.controller";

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
  app.getHttpAdapter().getInstance().all("/api/auth/*", toNodeHandler(auth));
  const json = express.json();
  // Nur der CSV-Import darf größere Bodys schicken (Datei bis 1 MB im JSON).
  const bigJson = express.json({ limit: "2mb" });
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) =>
    (req.path.startsWith("/players/import") ? bigJson : json)(req, res, (err?: any) => {
      if (!err) return next();
      const tooLarge = err.type === "entity.too.large";
      if (!tooLarge && err.type !== "entity.parse.failed") { const st = Number(err.status ?? err.statusCode); if (st === 415) return void res.status(415).json({ message: "Bitte Eingaben prüfen.", details: ["Nicht unterstütztes Anfrageformat"], statusCode: 415 }); if (!(st >= 400 && st < 500)) return next(err); }
      res.status(tooLarge ? 413 : 400).json({ message: tooLarge ? "Die Anfrage ist zu groß." : "Bitte Eingaben prüfen.", details: tooLarge ? [] : ["Kein gültiges JSON"], statusCode: tooLarge ? 413 : 400 });
    }));
  app.disable("x-powered-by");
  if (!docs) return app;
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("OpenHockey API").setVersion(APP_VERSION).build());
  SwaggerModule.setup("api/docs", app, doc);
  return app;
}
