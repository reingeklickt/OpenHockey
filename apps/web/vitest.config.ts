import { defineConfig } from "vitest/config";

// Next.js braucht in tsconfig.json "jsx": "preserve". Vite (ab 8 über Oxc) übernimmt das sonst für die Tests
// und kann .tsx-Dateien dann nicht lesen. Für die Tests wird JSX deshalb direkt umgewandelt.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
});
