import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "..");

/**
 * Mehrsprachigkeit (docs/Mehrsprachigkeit-Plan.md): Dateien, die schon über die Sprachdateien laufen.
 * Jeder weitere Umbau-PR (Teil B) ergänzt hier seine Dateien; danach fällt jeder neue feste Text auf.
 */
const DONE = [
  "app/layout.tsx", "app/page.tsx", "app/not-found.tsx", "app/forgot/page.tsx", "app/reset/page.tsx", "app/invite/page.tsx",
  "app/konto/page.tsx", "app/konto/bereiche.tsx", "app/konto/[bereich]/page.tsx",
  "lib/Footer.tsx", "lib/Providers.tsx", "lib/LanguageSettings.tsx", "lib/shell/AppShell.tsx", "lib/shell/nav.ts", "lib/shell/Plain.tsx",
  "lib/ui/Toast.tsx", "lib/ui/Confirm.tsx", "lib/ui/Rsvp.tsx",
  "lib/tests/TestHistory.tsx", "lib/tests/TestChart.tsx", "app/tests/vergleich/page.tsx", "app/tests/Targets.tsx",
  "app/kalender/page.tsx", "app/start/page.tsx", "app/me/page.tsx", "app/events/[id]/page.tsx", "app/events/[id]/extras.tsx",
  "app/events/[id]/training.tsx", "app/events/[id]/games.tsx", "app/events/[id]/nominations.tsx", "app/mitteilungen/page.tsx", "app/mitteilungen/[id]/page.tsx",
  "app/suche/page.tsx", "app/kontakte/page.tsx", "lib/PushSettings.tsx", "lib/CalendarFeed.tsx",
  "app/kader/page.tsx", "app/kader/Teilgruppen.tsx", "app/spieler/[id]/page.tsx", "app/spieler/[id]/stats.tsx", "app/training/page.tsx",
  "app/training/plan/[id]/page.tsx", "app/training/uebung/[id]/page.tsx", "lib/SportProfile.tsx", "lib/BodyHistory.tsx", "lib/Loans.tsx",
  "lib/ParentAccess.tsx", "lib/ContactSettings.tsx", "lib/PrivacySettings.tsx", "app/teams/[id]/new/page.tsx", "lib/TeamOptions.tsx", "lib/Venue.tsx",
];
/** Eigennamen, die in jeder Sprache gleich bleiben. */
const ALLOWED = new Set(["OpenHockey"]);

/** Sichtbarer Text im Quelltext: Text zwischen JSX-Tags und Textattribute mit Buchstaben. Kommentare werden vorher entfernt. */
function fixedTexts(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  const jsx = [...code.matchAll(/(?<![=-])>([^<>{}]*[A-Za-zÄÖÜäöüß]{2,}[^<>{}]*)</g)].map((m) => m[1]!.trim()).filter((t) => !/[;=()]|\s\?\s|^:/.test(t));
  const attrs = [...code.matchAll(/\b(?:aria-label|placeholder|title|label|intro|hint|textValue)="([^"]*[A-Za-zÄÖÜäöüß][^"]*)"/g)].map((m) => m[1]!);
  // Zeichenketten mit Umlaut oder Leerzeichen zwischen Wörtern, außerhalb von Imports und Klassennamen (deutsche Sätze in Code).
  const strings = [...code.matchAll(/"([A-ZÄÖÜ][a-zäöüß]+(?: [a-zäöüßA-ZÄÖÜ]+)+[.!?]?)"/g)].map((m) => m[1]!);
  return [...jsx, ...attrs, ...strings].filter((t) => t && !ALLOWED.has(t));
}

describe("Mehrsprachigkeit: keine festen Texte in umgestellten Dateien", () => {
  for (const f of DONE) {
    it(f, () => {
      expect(fixedTexts(readFileSync(join(WEB, f), "utf8"))).toEqual([]);
    });
  }
  it("findet feste Texte (Selbsttest)", () => {
    expect(fixedTexts(`<Button aria-label="Menü">Speichern</Button>; setError("Das hat nicht geklappt.")`)).toEqual(["Speichern", "Menü", "Das hat nicht geklappt."]);
  });
});

describe("Formate richten sich nach der Sprache", () => {
  it("kein fest verdrahtetes de-DE mehr in der Web-App", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (d: string): string[] => readdirSync(d).flatMap((x) => {
      const p = join(d, x);
      if (x === "node_modules" || x === ".next") return [];
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(x) ? [p] : [];
    });
    const hits = [...walk(join(WEB, "app")), ...walk(join(WEB, "lib"))].filter((p) => readFileSync(p, "utf8").includes('"de-DE"'));
    expect(hits).toEqual([]);
  });
});
