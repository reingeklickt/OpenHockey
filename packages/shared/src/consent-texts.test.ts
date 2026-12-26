import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSENT_TEXT_KEYS, CONSENT_TEXT_VERSIONS, type ConsentPurpose } from "./consent-texts";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const at = (messages: unknown, key: string) => key.split(".").reduce<any>((o, k) => o?.[k], messages) as string;

describe("Fassungen der Einwilligungstexte", () => {
  for (const purpose of Object.keys(CONSENT_TEXT_VERSIONS) as ConsentPurpose[]) {
    const dir = purpose.replace(":", "_"), version = CONSENT_TEXT_VERSIONS[purpose];
    for (const locale of ["de", "en"]) it(`${purpose} (${locale}): angezeigter Text ist die aktuelle Fassung`, () => {
      const messages = JSON.parse(read(`messages/${locale}.json`));
      const { title, text } = CONSENT_TEXT_KEYS[purpose];
      // Schlägt das fehl, wurde der Text geändert: neue Fassung anlegen (siehe consent-texts.ts), die alte Datei nicht anpassen.
      expect(`${at(messages, title)}\n\n${at(messages, text)}\n`).toBe(read(`consent-texts/${dir}/v${version}.${locale}.txt`));
    });
    it(`${purpose}: alle früheren Fassungen liegen vor`, () => {
      const want = Array.from({ length: version }, (_, i) => [`v${i + 1}.de.txt`, `v${i + 1}.en.txt`]).flat().sort();
      expect(readdirSync(new URL(`consent-texts/${dir}/`, root)).sort()).toEqual(want);
    });
  }
});
