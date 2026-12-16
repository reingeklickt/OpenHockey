#!/usr/bin/env node
// Schreibt THIRD_PARTY_LICENSES.txt: alle Laufzeit-Abhängigkeiten mit Version, Lizenz und Lizenztext.
// MIT, BSD, Apache und Co. verlangen, dass der Lizenztext mit jeder Kopie weitergegeben wird; die Docker-Images tun das hiermit.
// Aufruf im Repo-Wurzelordner nach `pnpm install`: node scripts/third-party-licenses.mjs <pnpm-Filter> <Zieldatei>
// Beispiel: node scripts/third-party-licenses.mjs @openhockey/api... THIRD_PARTY_LICENSES.txt
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [filter, out] = process.argv.slice(2);
if (!filter || !out) { console.error("Aufruf: node scripts/third-party-licenses.mjs <pnpm-Filter> <Zieldatei>"); process.exit(1); }

const json = execFileSync("pnpm", ["licenses", "list", "--json", "--prod", "--filter", filter], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const byLicense = JSON.parse(json);
const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$|^licen[cs]e[-_.]/i;

const entries = [];
for (const [license, pkgs] of Object.entries(byLicense)) {
  for (const p of pkgs) {
    if (p.name.startsWith("@openhockey/")) continue;
    const texts = [];
    for (const dir of p.paths ?? []) {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((f) => LICENSE_FILE.test(f)).sort()) {
        const t = readFileSync(join(dir, f), "utf8").trim();
        if (t && !texts.includes(t)) texts.push(t);
      }
      if (texts.length) break; // eine Version genügt, die Texte sind je Paket gleich
    }
    entries.push({ name: p.name, versions: p.versions.join(", "), license, homepage: p.homepage, texts });
  }
}
entries.sort((a, b) => a.name.localeCompare(b.name));

const line = "=".repeat(78);
const parts = [
  "OpenHockey enthält die folgenden Bibliotheken anderer Autorinnen und Autoren.",
  "Für jede gilt ihre eigene Lizenz; der Lizenztext steht jeweils darunter, soweit das Paket ihn mitliefert.",
  `Erzeugt mit scripts/third-party-licenses.mjs (${entries.length} Pakete).`,
  "",
];
for (const e of entries) {
  parts.push(line, `${e.name} ${e.versions}`, `Lizenz: ${e.license}${e.homepage ? `\nQuelle: ${e.homepage}` : ""}`, line, "");
  parts.push(e.texts.length ? e.texts.join("\n\n") : `(Kein Lizenztext im Paket. Es gilt die Lizenz ${e.license}.)`, "");
}
writeFileSync(out, parts.join("\n"));
const missing = entries.filter((e) => !e.texts.length).length;
console.log(`${out}: ${entries.length} Pakete, ${missing} ohne eigenen Lizenztext.`);
