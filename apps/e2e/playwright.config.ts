import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const WEB = 3100, API = 3101, SMTP = 1025, MAIL_HTTP = 8026, FITNESS = 8027, EXTENSION = 8090, ASSOCIATION = 8028, OFFICE = 8029;
/** M26: Nachbau von Google und Microsoft; vereinskonto.spec.ts setzt dort, wer sich anmeldet. */
export const OFFICE_URL = `http://127.0.0.1:${OFFICE}`;
/** M23 Teil B: Nachbau eines Verbandssystems; verbandsdaten.spec.ts setzt dort den Spielplan. */
export const ASSOCIATION_URL = `http://127.0.0.1:${ASSOCIATION}`;
/** #55: Analyse-Dienst; video.spec.ts startet dort einen Ersatz. */
export const E2E_ANALYSIS = { port: 8095, secret: "e2e-analyse-e2e-analyse-e2e-analyse" };
const DB = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
/** v0.9.0 Teil K: Videos der Oberflächentests (der Test ruft den Video-Dienst mit `--once` selbst auf). */
export const E2E_VIDEO_DIR = join(tmpdir(), "openhockey-e2e-videos");

/** #56: das mitgelieferte Beispiel als installierte Erweiterung, mit eigenem Geheimnis je Lauf. */
const EXTENSIONS_DIR = join(tmpdir(), "openhockey-e2e-extensions");
const EXAMPLE = join(import.meta.dirname, "../../examples/extension");
if (!existsSync(join(EXTENSIONS_DIR, "example/secret"))) {
  mkdirSync(join(EXTENSIONS_DIR, "example"), { recursive: true });
  writeFileSync(join(EXTENSIONS_DIR, "example/secret"), randomBytes(32).toString("hex"));
}
copyFileSync(join(EXAMPLE, "example/extension.json"), join(EXTENSIONS_DIR, "example/extension.json"));

export default defineConfig({
  testDir: "tests",
  // Die Tests teilen sich eine Datenbank und bauen teils aufeinander auf: ein Worker, feste Reihenfolge.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${WEB}`,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm exec tsx mail-sink.ts",
      url: `http://127.0.0.1:${MAIL_HTTP}/`,
      env: { SMTP_PORT: String(SMTP), MAIL_HTTP_PORT: String(MAIL_HTTP) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // #171: Nachbau des Fitness-Anbieters.
      command: "pnpm exec tsx fitness-provider.ts",
      url: `http://127.0.0.1:${FITNESS}/`,
      env: { FITNESS_PORT: String(FITNESS) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // M23 Teil B: Nachbau eines Verbandssystems.
      command: "pnpm exec tsx association-provider.ts",
      url: `${ASSOCIATION_URL}/`,
      env: { ASSOCIATION_PORT: String(ASSOCIATION) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // M26: Nachbau von Google und Microsoft.
      command: "pnpm exec tsx office-provider.ts",
      url: `${OFFICE_URL}/`,
      env: { OFFICE_PORT: String(OFFICE) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // #56: Beispiel-Erweiterung (ohne Schlüssel antwortet sie mit 400, das zählt als erreichbar).
      command: "node server.mjs",
      cwd: EXAMPLE,
      url: `http://127.0.0.1:${EXTENSION}/`,
      env: { PORT: String(EXTENSION), OPENHOCKEY_URL: `http://127.0.0.1:${API}`, EXTENSION_SECRET_FILE: join(EXTENSIONS_DIR, "example/secret") },
      reuseExistingServer: !process.env.CI,
    },
    {
      // Datenbank neu aufsetzen, dann die echte API starten (Mail-Worker läuft alle 15 s, Ratenbegrenzung aus).
      command: "pnpm exec tsx db-setup.ts && pnpm --filter @openhockey/api exec tsx src/main.ts",
      // M8: /health statt /api/docs, damit der Start mit tsx (ohne Typ-Metadaten) den Health-Check wirklich aufruft.
      url: `http://127.0.0.1:${API}/health`,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
      env: {
        DATABASE_URL: DB, PORT: String(API), NODE_ENV: "development", APP_SECRET: "e2e-secret-e2e-secret-e2e-secret",
        WEB_URL: `http://localhost:${WEB}`, SMTP_URL: `smtp://127.0.0.1:${SMTP}`, DISABLE_RATE_LIMIT: "1",
        // #324: Die Pflicht zum zweiten Faktor prüfen die API-Tests; zweiter-faktor.spec.ts prüft Einrichten und Anmelden.
        MFA_ENFORCE: "0",
        // M27 Teil D: Ohne diese Angabe lässt sich das Aufnahmeformular nicht veröffentlichen.
        TRUSTED_PROXIES: "127.0.0.1,::1",
        IMPRINT_URL: "https://verein.example/impressum", PRIVACY_URL: "https://verein.example/datenschutz",
        VIDEO_DIR: E2E_VIDEO_DIR, EXTENSIONS_DIR, VIDEO_ANALYSIS_URL: `http://127.0.0.1:${E2E_ANALYSIS.port}`, VIDEO_ANALYSIS_SECRET: E2E_ANALYSIS.secret, FITNESS_TEST_CLOUD_URL: `http://127.0.0.1:${FITNESS}`, CONNECTION_TEST_URL: ASSOCIATION_URL, OFFICE_TEST_URL: OFFICE_URL,
      },
      stdout: "pipe",
    },
    {
      // Der Browser spricht nur mit dem Web-Server; /api/* wird zur API weitergereicht (Adresse wird beim Build festgelegt).
      command: `pnpm --filter @openhockey/web exec next build && pnpm --filter @openhockey/web exec next start -p ${WEB}`,
      url: `http://localhost:${WEB}/`,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
      env: { API_URL: `http://127.0.0.1:${API}` },
    },
  ],
});
