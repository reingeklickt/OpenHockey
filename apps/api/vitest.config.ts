import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [swc.vite({ jsc: { parser: { syntax: "typescript", decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: "es2022" } })],
  // #324: Die Pflicht zum zweiten Faktor prüft two-factor.test.ts, alle anderen Tests melden sich nur mit Passwort an.
  test: { fileParallelism: false, env: { MFA_ENFORCE: "0" } },
});
