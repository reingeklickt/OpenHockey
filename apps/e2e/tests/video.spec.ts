import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";
import pg from "pg";
import { E2E_ANALYSIS, E2E_VIDEO_DIR } from "../playwright.config";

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
    await page.goto("/verwaltung/module");
    const mod = page.getByRole("checkbox", { name: /^Video Spielvideos/ });
    // Idempotent, damit ein Wiederholungslauf nach einem Abbruch nicht wieder ausschaltet.
    if (!(await mod.isChecked())) await mod.click();
    await expect(mod).toBeChecked();
    // #55: Der Verein erlaubt die automatische Erkennung (Standard aus).
    await page.goto("/video/einstellungen");
    const allow = page.getByRole("checkbox", { name: /^Erkennung erlauben/ });
    await expect(allow).not.toBeChecked();
    await allow.click();
    await expect(allow).toBeChecked();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/video");
    // Frühere Specs können dem Trainer weitere Teams geben: ausdrücklich die U11 wählen (nur Spieler unter 14).
    const teamSelect = page.getByLabel("Team", { exact: true });
    if (await teamSelect.count()) await teamSelect.selectOption({ label: "U11 A" });
    await page.getByLabel("Titel").fill("Testspiel E2E");
    await page.getByLabel("Videodatei").setInputFiles(file);
    await page.getByRole("button", { name: "Hochladen" }).click();
    // Rechtsprüfung 21.12.: Die U11 hat nur Spieler unter 14, ohne Einwilligung aller lässt sich kein Video anlegen.
    await expect(page.getByText(/Athleten unter 14 Jahren dürfen nur mit Einwilligung gefilmt werden/)).toBeVisible();
    // QA 24.12.: alle fehlenden Spieler der U11 stehen da, nicht nur die ersten fünf.
    expect((await page.getByText(/Die Einwilligung fehlt bei/).innerText()).split(";").length).toBeGreaterThan(5);
    // Einwilligung der Eltern für alle (wie über „Mein Konto → Video“), nach dem Anlegen wieder zurückgenommen, damit unten
    // das Einwilligen von Ben über die Oberfläche geprüft werden kann (die Regel greift nur beim Anlegen).
    const sql = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e" });
    await sql.connect();
    const granted = await sql.query(`insert into consents (player_id, guardian_user_id, purpose, granted_at)
      select l.player_id, min(l.parent_user_id::text)::uuid, 'video', now() from parent_player_links l
      join team_memberships m on m.player_id = l.player_id and (m.valid_to is null or m.valid_to > now()) join teams t on t.id = m.team_id and t.name = 'U11 A'
      where l.valid_to is null or l.valid_to > now() group by l.player_id returning id`);
    await page.getByRole("button", { name: "Hochladen" }).click();
    await expect(page.getByText(/Hochgeladen\. Das Video wird jetzt umgewandelt/)).toBeVisible({ timeout: 30_000 });
    await sql.query("update consents set revoked_at = now() where id = any($1::uuid[])", [granted.rows.map((r) => r.id)]);
    await expect(page.getByText("in der Warteschlange")).toBeVisible();

    const worker = () => promisify(execFile)("pnpm", ["--filter", "@openhockey/api", "exec", "tsx", "src/video-worker-main.ts", "--once"], {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e", APP_SECRET: "e2e-secret-e2e-secret-e2e-secret", VIDEO_DIR: E2E_VIDEO_DIR, NODE_ENV: "development", VIDEO_ANALYSIS_URL: `http://127.0.0.1:${E2E_ANALYSIS.port}`, VIDEO_ANALYSIS_SECRET: E2E_ANALYSIS.secret },
      timeout: 120_000,
    });
    await worker();

    await page.reload();
    await page.getByRole("link", { name: /Testspiel E2E/ }).click();
    await expect(page).toHaveURL(/\/video\/[0-9a-f-]+$/);

    // #483: Ist der Abspiel-Link fast abgelaufen, holt der Player beim nächsten Abschnitt einen neuen und spielt damit weiter.
    // Der Test-Chromium kann kein H.264, für das Laden der Abschnitte genügt die Zusage.
    const later = await page.context().newPage();
    await later.addInitScript(() => { MediaSource.isTypeSupported = () => true; });
    await later.route("**/index.m3u8", async (r) => {
      await later.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 50 * 60_000; });
      await r.continue();
    }, { times: 1 });
    const links: string[] = [];
    later.on("response", async (r) => { if (r.url().endsWith("/play")) links.push((await r.json()).src); });
    const segment = later.waitForResponse((r) => r.url().endsWith(".ts"));
    await later.goto(page.url());
    const got = await segment;
    await expect.poll(() => links.length).toBe(2);
    expect(links[1]).not.toBe(links[0]);
    expect(got.status()).toBe(200);
    expect(got.url()).toContain(links[1]!.replace("master.m3u8", ""));
    await later.close();
    await page.getByRole("group", { name: "Knopfleiste" }).getByRole("button", { name: "Tor" }).click();
    await expect(page.getByText("Marker „Tor“ gesetzt.")).toBeVisible();

    // QA 24.12.: Zeichnen ließ die ganze Seite abstürzen (react-konva passte nicht zum React von Next).
    await page.getByRole("button", { name: "Standbild zeichnen" }).click();
    const canvas = page.locator("canvas").first();
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 90, { steps: 5 });
    await page.mouse.up();
    await page.getByRole("button", { name: /^Bei .* speichern$/ }).click();
    await expect(page.getByText("Zeichnung gespeichert.")).toBeVisible();
    await expect(page.getByText("Gespeicherte Zeichnungen")).toBeVisible();

    // #55 Video III: Trainer startet die Erkennung, ein Ersatz für den Analyse-Dienst findet in jedem Bild zwei Personen.
    const box55 = page.getByRole("region", { name: "Automatische Erkennung" });
    await box55.getByRole("button", { name: "Erkennung starten" }).click();
    await expect(box55.getByText("In der Warteschlange.")).toBeVisible();
    // Ein Aussetzer beim Nachfragen verschwindet mit der nächsten Antwort von selbst.
    await page.route("**/api/videos/*/analysis", (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
    await expect(box55.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
    await expect(box55.getByText("In der Warteschlange.")).toBeVisible();
    const service = createServer((req, res) => {
      req.resume().on("end", () => res.writeHead(req.headers.authorization === `Bearer ${E2E_ANALYSIS.secret}` ? 200 : 401).end(JSON.stringify(req.url === "/v1/model"
        ? { api: 1, name: "Ersatz", width: 416, height: 416, labels: ["person"] }
        : { detections: [{ label: "person", score: 0.9, box: [0.1, 0.2, 0.1, 0.5] }, { label: "person", score: 0.8, box: [0.6, 0.3, 0.1, 0.4] }] })));
    });
    await new Promise<void>((r) => service.listen(E2E_ANALYSIS.port, "127.0.0.1", r));
    try { await worker(); } finally { service.close(); }
    await expect(box55.getByText(/^Bei \d:\d\d 2 Personen im Bild\.$/)).toBeVisible({ timeout: 15_000 });
    await box55.getByRole("checkbox", { name: /^Im Standbild einzeichnen/ }).click();
    await expect(page.locator("svg [data-label=person]")).toHaveCount(2);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/video-erkennung.png`, fullPage: true });
    await box55.getByRole("button", { name: "Ergebnis löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(box55.getByRole("button", { name: "Erkennung starten" })).toBeVisible();

    // QA 24.12.: Durchklicken der Knopfleiste speichert nichts, ein geleertes Feld wird nicht still zu 0 Sekunden.
    await page.goto("/video/einstellungen");
    const patches: string[] = [];
    page.on("request", (r) => { if (r.method() === "PATCH") patches.push(r.url()); });
    const lead = page.getByLabel("Vorlauf in Sekunden").first();
    const before = await lead.inputValue();
    await lead.focus();
    await page.keyboard.press("Tab");
    await lead.fill("");
    await page.keyboard.press("Tab");
    await expect(lead).toHaveValue(before);
    expect(patches).toEqual([]);

    // QA 24.12.: ?team= wählt das Team (Zurück-Link am Video), auch auf „Umfragen“.
    const { rows: [other] } = await sql.query(`insert into staff_assignments (user_id, team_id, role, valid_from)
      select u.id, t.id, 'head_coach', now() - interval '1 day' from users u, teams t, teams u11 where u.email = $1 and t.name like 'U13%' and u11.name = 'U11 A' and t.club_id = u11.club_id
      limit 1 returning id, team_id`, [users.coach]);
    const { rows: [u11] } = await sql.query("select team_id from videos where title = 'Testspiel E2E'");
    for (const path of ["/video", "/umfragen"]) for (const id of [other.team_id, u11.team_id]) {
      await page.goto(`${path}?team=${id}`);
      await expect(page.getByLabel("Team", { exact: true })).toHaveValue(id);
    }
    await sql.query("delete from staff_assignments where id = $1", [other.id]);

    // QA 24.12.: Nach der Löschfrist führt die Zeile nicht mehr zu „Nicht gefunden“, sondern sagt, was los ist.
    const { rows: [due] } = await sql.query("select delete_after::text as d from videos where title = 'Testspiel E2E'");
    await sql.query("update videos set delete_after = '2020-01-01' where title = 'Testspiel E2E'");
    await page.goto(`/video?team=${u11.team_id}`);
    await expect(page.getByText(/Löschfrist abgelaufen, wird in Kürze gelöscht/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Testspiel E2E/ })).toHaveCount(0);
    await sql.query("update videos set delete_after = $1 where title = 'Testspiel E2E'", [due.d]);

    // QA 26.12. ISSUE-005: Der Grund einer gescheiterten Umwandlung kommt vom Server und stand in der englischen Liste auf Deutsch.
    await sql.query("update videos set status = 'failed', error = 'Kein unterstütztes Videoformat' where title = 'Testspiel E2E'");
    await sql.query("update users set locale = 'en' where email = $1", [users.coach]);
    await page.goto(`/video?team=${u11.team_id}`);
    await expect(page.getByText(/Unsupported video format/)).toBeVisible();
    await sql.query("update videos set status = 'ready', error = null where title = 'Testspiel E2E'");
    await sql.query("update users set locale = 'de' where email = $1", [users.coach]);
    await page.goto("/konto/sprache");
    await expect(page.locator("html")).toHaveAttribute("lang", "de");

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto/video");
    await page.getByRole("checkbox", { name: /Video-Aufnahmen: Ben/ }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.goto("/video");
    await expect(page.getByText("Mit dir wurde noch kein Video geteilt.")).toBeVisible();

    // #49: Widerruf für ein Kind unter 14. Der Trainer sieht die Frist, danach die Sperre, und entscheidet je Kind.
    // Vor zwei Tagen gefilmt: Frühere Specs melden Ben am selben Tag in ein anderes Team um.
    await sql.query("update videos set created_at = created_at - interval '2 days' where title = 'Testspiel E2E'");
    await page.goto("/konto/video");
    await page.getByRole("checkbox", { name: /Video-Aufnahmen: Ben/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
    await expect(page.getByText(/^Widerrufen\./)).toBeVisible();
    await forgetSession(page);
    await login(page, users.coach);
    await page.goto(`/video?team=${u11.team_id}`);
    const line = page.getByRole("link", { name: /Testspiel E2E/ });
    await expect(line).toContainText("Prüfen bis");
    await sql.query("update video_reviews set due_at = now() - interval '1 hour'");
    await page.reload();
    await expect(line).toContainText("gesperrt");
    await line.click();
    await expect(page.getByText(/^Das Video ist seit dem .* gesperrt\./)).toBeVisible();
    await expect(page.getByLabel("Videodatei")).toBeAttached();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/video-pruefung.png`, fullPage: true });
    await page.getByRole("button", { name: /^Ben .*Nicht zu erkennen/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Nicht zu erkennen" }).click();
    await expect(page.getByText("Entschieden.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Einwilligung fehlt" })).toHaveCount(0);
    await sql.end();

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await page.getByRole("checkbox", { name: /^Video Spielvideos/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Video Spielvideos/ })).not.toBeChecked();
  });
});
