import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * QA M8: Betriebsdateien (Dockerfile, Compose, Skripte), die sich in Unit-Tests sonst nicht prüfen lassen.
 * Der Compose-Smoke-Test in der CI läuft ohne Terminal und ohne Netzsperre, er sieht diese Fehler nicht.
 */
const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

/** Block eines Dienstes in docker-compose.yml (zwei Leerzeichen eingerückt, bis zum nächsten Dienst). */
function service(name: string): string {
  const compose = read("docker-compose.yml");
  const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][a-z-]*:\\n|\\n[a-z]|$)`).exec(compose);
  if (!m) throw new Error(`Dienst ${name} fehlt in docker-compose.yml`);
  return m[1]!;
}

describe("Betrieb: Docker und Skripte", () => {
  // ISSUE-001: Ohne pnpm im Image lädt Corepack es bei jedem `pnpm`-Aufruf (migrate, club:create, seed) aus dem Netz
  // und fragt im Terminal nach. restore.sh blieb dabei mit leerer App an der Rückfrage stehen.
  it("API-Image enthält pnpm, zur Laufzeit lädt Corepack nichts nach", () => {
    const df = read("docker/api.Dockerfile");
    expect(df).toMatch(/ENV COREPACK_HOME=\S+/);
    expect(df).toMatch(/RUN corepack install/);
    const offline = df.indexOf("COREPACK_ENABLE_NETWORK=0");
    expect(offline).toBeGreaterThan(df.indexOf("RUN corepack install"));
  });

  // ISSUE-003: Der Seed legt Konten mit bekanntem Passwort an. Gesperrt ist er nur bei NODE_ENV=production.
  it("Seed ist im Compose-Betrieb gesperrt (migrate läuft mit NODE_ENV=production)", () => {
    expect(service("migrate")).toMatch(/NODE_ENV: production/);
    expect(service("api")).toMatch(/NODE_ENV: production/);
  });

  // ISSUE-002: `docker compose exec` läuft mit umask 0000, die Sofort-Sicherung war für alle lesbar und schreibbar.
  it("Sicherungen entstehen nur für den Besitzer lesbar (nächtlich und sofort)", () => {
    expect(read("scripts/backup-now.sh")).toMatch(/umask 077[^\n]*\/backup\.sh/);
    expect(service("backup")).toMatch(/umask 077[^\n]*\/init\.sh/);
  });
});

describe("Betrieb: QA 14.12. (Checkliste docs/Betrieb.md)", () => {
  // ISSUE-001: Compose hängt `ports` aus einer docker-compose.override.yml an die vorhandenen an, statt sie zu ersetzen.
  // Der frühere Doku-Tipp `ports: ["127.0.0.1:3000:3000"]` band Port 3000 doppelt, die Web-App startete nicht mehr.
  it("Web-Port ist über WEB_PORT einstellbar, die Doku nennt keinen override für ports", () => {
    expect(service("web")).toMatch(/ports: \["\$\{WEB_PORT:-3000\}:3000"\]/);
    expect(read(".env.example")).toMatch(/^WEB_PORT=/m);
    const betrieb = read("docs/Betrieb.md");
    expect(betrieb).toMatch(/WEB_PORT=127\.0\.0\.1:3000/);
    expect(betrieb).not.toMatch(/override\.yml[^\n]*ports/);
  });
});
