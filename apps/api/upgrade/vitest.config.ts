import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../vitest.config";

// Nur über scripts/upgrade-test.sh: braucht die Datenbanken, die der Code der alten Versionen angelegt hat.
export default mergeConfig(base, defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: { include: ["upgrade.test.ts"], testTimeout: 120_000 },
}));
