// ESLint für das ganze Repo: `pnpm lint`. Bestehende Funde (vor allem `any`) stehen je Datei gezählt in
// eslint-suppressions.json; neue fallen auf. Nach dem Aufräumen: `pnpm lint --prune-suppressions`.
import js from "@eslint/js";
import next from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/", "**/.next/", "**/dist/", "**/next-env.d.ts", "**/playwright-report/", "**/test-results/", "apps/web/public/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Mit _ beginnende Namen sind absichtlich ungenutzt (z. B. Parameter, die ein Decorator braucht).
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { console: "readonly", process: "readonly", URL: "readonly", fetch: "readonly" } },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks, "@next/next": next },
    settings: { next: { rootDir: "apps/web" } },
    rules: {
      ...next.configs.recommended.rules,
      ...next.configs["core-web-vitals"].rules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
);
