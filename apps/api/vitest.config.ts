import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [swc.vite({ jsc: { parser: { syntax: "typescript", decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: "es2022" } })],
  // #324: Die Pflicht zum zweiten Faktor prüft two-factor.test.ts, alle anderen Tests melden sich nur mit Passwort an.
  // Jede Datei legt in beforeAll ihre eigene Datenbank an. Stockt die Festplatte (drop database wartet auf einen Checkpoint), reichen
  // die 10 s von vitest nicht, und die ganze Datei gilt als gescheitert (QA v0.12.1, CI auf main). Zeitlimits der Tests bleiben.
  test: { fileParallelism: false, hookTimeout: 60_000, env: { MFA_ENFORCE: "0" } },
});
