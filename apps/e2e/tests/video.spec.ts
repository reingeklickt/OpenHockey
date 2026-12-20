import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";
import { E2E_VIDEO_DIR } from "../playwright.config";

/**
 * v0.9.0 Teil K–M: Admin schaltet Video ein, der Trainer lädt ein kurzes Video hoch (tus), der Video-Dienst wandelt es um
 * (hier mit `--once` aus dem Test gestartet), der Trainer setzt einen Marker; ein Elternteil willigt für Ben ein. Am Ende
 * schaltet der Admin den Bereich wieder aus. Signierte Links, Ausschnitte, Freigaben, Widerruf und Löschfrist prüft
 * apps/api/src/v090k.test.ts (das Abspielen braucht H.264 im Browser, das der Test-Chromium nicht immer hat).
 */
test.describe("v0.9.0 Teil K–M: Video", () => {
  test("einschalten, hochladen, umwandeln, markieren, einwilligen", async ({ page }) => {
    test.setTimeout(180_000);
    const dir = mkdtempSync(join(tmpdir(), "oh-e2e-clip-"));
    const file = join(dir, "spiel.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25", "-t", "4", "-pix_fmt", "yuv420p", "-c:v", "libx264", file]);

    await login(page, users.admin);
    await page.goto("/einstellungen");
    const mod = page.getByRole("checkbox", { name: /^Video Spielvideos/ });
    await mod.click();
    await expect(mod).toBeChecked();

    await page.context().clearCookies();
    await login(page, users.coach);
    await page.goto("/video");
    await page.getByLabel("Titel").fill("Testspiel E2E");
    await page.getByLabel("Videodatei").setInputFiles(file);
    await page.getByRole("button", { name: "Hochladen" }).click();
    await expect(page.getByText(/Hochgeladen\. Das Video wird jetzt umgewandelt/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("in der Warteschlange")).toBeVisible();

    execFileSync("pnpm", ["--filter", "@openhockey/api", "exec", "tsx", "src/video-worker-main.ts", "--once"], {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e", APP_SECRET: "e2e-secret-e2e-secret-e2e-secret", VIDEO_DIR: E2E_VIDEO_DIR, NODE_ENV: "development" },
      stdio: "pipe",
      timeout: 120_000,
    });

    await page.reload();
    await page.getByRole("link", { name: /Testspiel E2E/ }).click();
    await expect(page).toHaveURL(/\/video\/[0-9a-f-]+$/);
    await page.getByRole("group", { name: "Knopfleiste" }).getByRole("button", { name: "Tor" }).click();
    await expect(page.getByText("Marker „Tor“ gesetzt.")).toBeVisible();

    await page.context().clearCookies();
    await login(page, users.parent1);
    await page.goto("/konto/video");
    await page.getByRole("checkbox", { name: /Video-Aufnahmen: Ben/ }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.goto("/video");
    await expect(page.getByText("Mit dir wurde noch kein Video geteilt.")).toBeVisible();

    await page.context().clearCookies();
    await login(page, users.admin);
    await page.goto("/einstellungen");
    await page.getByRole("checkbox", { name: /^Video Spielvideos/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Video Spielvideos/ })).not.toBeChecked();
  });
});
