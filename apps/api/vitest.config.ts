import swc from "unplugin-swc";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [swc.vite({ jsc: { parser: { syntax: "typescript", decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: "es2022" } })],
  // #324: Die Pflicht zum zweiten Faktor prüft two-factor.test.ts, alle anderen Tests melden sich nur mit Passwort an.
  // Jede Datei legt in beforeAll ihre eigene Datenbank an. In der CI hat das einmal länger als die
  // 10 s von vitest gedauert, und die ganze Datei galt als gescheitert (v0.12.1). Ursache nicht belegt. Zeitlimits der Tests bleiben.
  // upgrade/ läuft nur über scripts/upgrade-test.sh (braucht die Datenbanken der alten Versionen).
  test: { exclude: [...configDefaults.exclude, "upgrade/**"], fileParallelism: false, hookTimeout: 60_000, env: { MFA_ENFORCE: "0" } },
});
