import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import express from "express";
import { isPublicAuthPath, isSecondStepPath, type Auth } from "./auth";
import { APP_VERSION } from "./version";
import { EXERCISE_IMAGE_UPLOAD_MAX, FINANCE_FILE_MAX, translateServerText } from "@openhockey/shared";
import { I18nExceptionFilter, requestLocale } from "./i18n-filter";
import { CONFIG, DB, VIDEO_STORAGE } from "./tokens";
import { mountVideoUploads, VIDEO_UPLOAD_PATH } from "./video-upload";

const IMAGE_PATH = /^\/(exercises\/[^/]+\/image|club\/logo)$/;

/** App muss mit `bodyParser: false` erzeugt werden: Better Auth liest den Body selbst. */
export function setupApp(app: NestExpressApplication, auth: Auth, docs = true, origins?: string[]) {
  // v0.9.0 Teil C: Fehlertexte in der Sprache der Anfrage (Cookie oh-locale, sonst Accept-Language).
  app.useGlobalFilters(new I18nExceptionFilter(app.getHttpAdapter()));
  const say = (req: express.Request, text: string) => translateServerText(text, requestLocale(req));
  // Antworten mit personenbezogenen Daten nicht zwischenspeichern. Bilder, Videos und Kalender-Abo setzen ihren eigenen Wert.
  app.getHttpAdapter().getInstance().use((_req: express.Request, res: express.Response, next: express.NextFunction) => { res.setHeader("Cache-Control", "no-store"); next(); });
  if (origins) {
    // Schreibende Aufrufe mit fremder Herkunft ablehnen (zusätzlich zu SameSite=Lax). Ohne Origin-Header (curl, Server-zu-Server) bleibt es erlaubt.
    app.getHttpAdapter().getInstance().use((req: express.Request, res: express.Response, next: express.NextFunction) => {
      const o = req.headers.origin;
      if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !o || origins.includes(o)) return next();
      res.status(403).json({ message: say(req, "Anfrage von fremder Herkunft abgelehnt."), statusCode: 403 });
    });
  }
  const authHandler = toNodeHandler(auth);
  app.getHttpAdapter().getInstance().all("/api/auth/{*splat}", async (req: express.Request, res: express.Response) => {
    if (!isPublicAuthPath(req.path)) return void res.sendStatus(404);
    if (isSecondStepPath(req.path) && (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))) return void res.sendStatus(404);
    return authHandler(req, res);
  });
  // v0.9.0 Teil K: tus-Upload liest den Body selbst (Datenstrom), daher vor den Body-Parsern.
  mountVideoUploads(app.getHttpAdapter().getInstance(), auth, app.get(DB), app.get(CONFIG), app.get(VIDEO_STORAGE));
  const json = express.json();
  // M15 Teil C: Spielplan per CSV, gleiche Grenze wie der Spielerimport.
  const FIXTURE_IMPORT_PATH = /^\/teams\/[0-9a-f-]{36}\/games\/import$/;
  // M16: Testwerte per CSV (Vorschau und Übernehmen), die Web-App lässt ebenfalls Dateien bis 1 MB zu.
  const TEST_DAY_IMPORT_PATH = /^\/test-days\/[0-9a-f-]{36}\/import(\/preview)?$/;
  // Fitnessdaten per CSV (Vorschau und Übernehmen), gleiche Grenze (#236).
  const FITNESS_IMPORT_PATH = /^\/players\/[0-9a-f-]{36}\/fitness\/[a-z]+\/(preview|import)$/;
  // Testverein als Datei (knapp 2 MB, zwei Saisons).
  const CLUB_FILE_PATHS = ["/club/test-club-import", "/first-run/test-club"];
  // „Daten importieren“: eine CSV je Bereich.
  const DATA_IMPORT_PATH = /^\/imports\/[a-z-]+$/;
  // Karrieredatei (bis 1 MB).
  const CAREER_IMPORT_PATH = /^\/players\/[0-9a-f-]{36}\/career\/import$/;
  // Nur die Importe dürfen größere Bodys schicken (Datei bis 1 MB im JSON).
  const bigJson = express.json({ limit: "2mb" });
  const clubFileJson = express.json({ limit: "4mb" });
  // M13: Bild an einer Übung oder Vereinslogo als rohe Bytes (Typ prüft sharp an den Bytes, nicht am Header).
  const image = express.raw({ type: () => true, limit: EXERCISE_IMAGE_UPLOAD_MAX });
  // M29: Beleg zu einem Zahler als rohe Bytes; die Art erkennt `fileType` am Inhalt.
  const FINANCE_FILE_PATH = /^\/finance\/parties\/[^/]+\/files$/;
  const financeFile = express.raw({ type: () => true, limit: FINANCE_FILE_MAX });
  const isFileImport = (path: string) => path.startsWith("/players/import") || FIXTURE_IMPORT_PATH.test(path) || TEST_DAY_IMPORT_PATH.test(path) || FITNESS_IMPORT_PATH.test(path) || path === "/tests/packages" || DATA_IMPORT_PATH.test(path) || CAREER_IMPORT_PATH.test(path);
  const parserFor = (path: string) => (IMAGE_PATH.test(path) ? image : FINANCE_FILE_PATH.test(path) ? financeFile : CLUB_FILE_PATHS.includes(path) ? clubFileJson : isFileImport(path) ? bigJson : json);
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => req.path.startsWith(VIDEO_UPLOAD_PATH) ? next() :
    parserFor(req.path)(req, res, (err?: any) => {
      // Express 5 lässt den Body ohne Inhalt (oder bei fremdem Content-Type) undefined, Express 4 setzte {}. So nennen die
      // Fehler wie vorher die fehlenden Felder statt nur „Pflichtfeld fehlt“ (QA v0.8.1 ISSUE-003).
      if (!err) { if (req.body === undefined) req.body = {}; return next(); }
      const tooLarge = err.type === "entity.too.large";
      if (!tooLarge && err.type !== "entity.parse.failed") { const st = Number(err.status ?? err.statusCode); if (st === 415) return void res.status(415).json({ message: say(req, "Bitte Eingaben prüfen."), details: [say(req, "Nicht unterstütztes Anfrageformat")], statusCode: 415 }); if (!(st >= 400 && st < 500)) return next(err); }
      res.status(tooLarge ? 413 : 400).json({ message: say(req, tooLarge ? (IMAGE_PATH.test(req.path) ? "Das Bild ist zu groß (höchstens 5 MB)." : FINANCE_FILE_PATH.test(req.path) ? "Die Datei ist zu groß (höchstens 10 MB)." : "Die Anfrage ist zu groß.") : "Bitte Eingaben prüfen."), details: tooLarge ? [] : [say(req, "Kein gültiges JSON")], statusCode: tooLarge ? 413 : 400 });
    }));
  app.disable("x-powered-by");
  if (!docs) return app;
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("OpenHockey API").setVersion(APP_VERSION).build());
  SwaggerModule.setup("api/docs", app, doc);
  return app;
}
