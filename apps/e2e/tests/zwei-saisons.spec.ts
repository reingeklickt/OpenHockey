import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { promisify } from "node:util";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";
import { HOME, login, openNewEvent, waitForMail } from "../helpers";
import { passDays } from "../time-shift";

/**
 * #458: ein Vorgang über zwei Saisons mit derselben erfundenen Athletin: Termin, Einladung, Zusage, Anwesenheit, Belastung, Ersttest ohne Netz,
 * Gespräch, Maßnahme, Saisonwechsel mit Teamwechsel, Nachtest. Oberfläche, API und Auskunft müssen dasselbe sagen.
 * Eigener Verein (nur in der Testdatenbank angelegt), damit keine andere Spec davon abhängt. Zeit vergeht über `passDays`, nicht durch Warten.
 * Jede Prüfung landet im Soll-Ist-Protokoll: als Anhang am Test und in der CI in der Zusammenfassung des Laufs.
 */
const DB = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
const TZ = "Europe/Berlin", DAY = 86_400_000;
const local = (at: Date) => at.toLocaleString("sv-SE", { timeZone: TZ }).slice(0, 16).replace(" ", "T");
const day = (offset: number) => local(new Date(Date.now() + offset * DAY)).slice(0, 10);

/** Was die App selbst tut, und was ein Mensch eintragen oder entscheiden muss. */
type Who = "App" | "Mensch";
const run = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_RUN_ID}.${process.env.GITHUB_RUN_ATTEMPT ?? 1}` : `lokal-${Date.now()}`;
/** Was dieser Lauf nicht belegt, mit dem Issue dazu. Nach der Umsetzung hier streichen und oben prüfen. */
const LIMITS = [
  "#322: Gerät, Ablauf und Bedingungen eines Tests sind nicht erfasst. „Gleiche Messmethode“ heißt hier: derselbe Test im Katalog.",
];

test.describe.serial("#458: vom ersten Termin bis zum Nachtest über zwei Saisons", () => {
  const sql = new pg.Client({ connectionString: DB });
  const tag = randomUUID().slice(0, 8), place = `Halle ${tag}`;
  const roles = ["admin", "trainerA", "trainerB", "mila", "ole", "nele"] as const;
  const mail = (who: (typeof roles)[number]) => `${who.toLowerCase()}-${tag}@dummy.test`;
  const as = {} as Record<(typeof roles)[number], { ctx: BrowserContext; page: Page; id: string }>;
  const id = {} as Record<"club" | "season1" | "season2" | "teamA" | "teamB" | "nextA" | "nextB" | "mila" | "ole" | "pia" | "nele" | "event" | "first" | "follow" | "measure", string>;
  const rows: { step: string; who: Who; want: string; got: string; ok: boolean }[] = [];

  /** Soll und Ist vergleichen und ins Protokoll schreiben, auch wenn es nicht stimmt. */
  function check(step: string, got: unknown, want: unknown, who: Who = "App") {
    const [g, w] = [got, want].map((v) => JSON.stringify(v) ?? "fehlt") as [string, string];
    rows.push({ step, who, want: w, got: g, ok: g === w });
    expect(got, step).toEqual(want);
  }
  async function send(who: (typeof roles)[number], method: string, path: string, data?: unknown) {
    const r = await as[who].ctx.request.fetch(`/api${path}`, { method, data });
    return { status: r.status(), body: await r.json().catch(() => null) };
  }
  async function ok(who: (typeof roles)[number], method: string, path: string, data?: unknown) {
    const r = await send(who, method, path, data);
    expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
    return r.body;
  }
  const one = async (text: string, values: unknown[]) => (await sql.query<{ id: string }>(text, values)).rows[0]!.id;
  /** Werte eines Tests im Profil, ältester zuerst. */
  const series = async (who: (typeof roles)[number], key: string, athlete = id.mila) =>
    ((await ok(who, "GET", `/players/${athlete}/tests`)).tests.find((t: { key: string }) => t.key === key)?.points ?? []).map((p: { value: number }) => p.value);

  const goal = (value: number) => ok("admin", "PUT", "/tests/catalog/ziel_a/targets", { targets: [{ ageFrom: 4, ageTo: 99, value }] });
  /** Je Testtag: Stand, Ziel und Urteil am Testtag, Ziel und Urteil mit heutigem Maßstab. */
  const ratings = async (who: (typeof roles)[number]) =>
    ((await ok(who, "GET", `/players/${id.mila}/tests`)).tests.find((t: { key: string }) => t.key === "ziel_a").points as { rating: { state: string }; target: { value: number } | null; verdict: string | null; today: { target: { value: number } | null; verdict: string | null } }[])
      .map((p) => [p.rating.state, p.target?.value, p.verdict, p.today.target?.value, p.today.verdict]);

  test.beforeAll(async ({ browser }) => {
    await sql.connect();
    id.club = await one("insert into clubs (name) values ($1) returning id", [`E2E Zwei Saisons ${tag}`]);
    await sql.query("insert into club_settings (club_id) values ($1)", [id.club]);
    const season = (name: string, from: number, to: number) => one("insert into seasons (club_id, name, start_date, end_date) values ($1, $2, $3, $4) returning id", [id.club, name, day(from), day(to)]);
    id.season1 = await season("Saison 1", -200, 20);
    id.season2 = await season("Saison 2", 21, 380);
    const team = (name: string) => one("insert into teams (club_id, season_id, name, age_group) values ($1, $2, $3, 'U15') returning id", [id.club, id.season1, name]);
    id.teamA = await team("Team A");
    id.teamB = await team("Team B");
    const since = new Date(Date.now() - 100 * DAY);
    const athlete = async (name: string, teamId: string) => {
      const p = await one("insert into players (club_id, first_name, last_name, birth_date) values ($1, $2, 'Erfunden', $3) returning id", [id.club, name, day(-13 * 365)]);
      await sql.query("insert into team_memberships (player_id, team_id, valid_from) values ($1, $2, $3)", [p, teamId, since]);
      return p;
    };
    id.mila = await athlete("Mila", id.teamA);
    id.ole = await athlete("Ole", id.teamA);
    id.pia = await athlete("Pia", id.teamA);
    id.nele = await athlete("Nele", id.teamB);
    for (const who of roles) {
      const user = await one("insert into users (name, email, email_verified) values ($1, $2, true) returning id", [`Konto ${who}`, mail(who)]);
      // Dasselbe Testpasswort wie die übrigen Testkonten.
      await sql.query("insert into accounts (user_id, account_id, provider_id, password) select $1::uuid, $1::text, 'credential', a.password from accounts a join users u on u.id = a.user_id where u.email = 'admin@dummy.test'", [user]);
      const ctx = await browser.newContext();
      as[who] = { ctx, page: await ctx.newPage(), id: user };
    }
    await sql.query("insert into club_roles (user_id, club_id, role) values ($1, $2, 'admin')", [as.admin.id, id.club]);
    for (const [who, teamId] of [["trainerA", id.teamA], ["trainerB", id.teamB]] as const) await sql.query("insert into staff_assignments (user_id, team_id, role, valid_from) values ($1, $2, 'head_coach', $3)", [as[who].id, teamId, since]);
    for (const who of ["mila", "ole", "nele"] as const) await sql.query("insert into parent_player_links (parent_user_id, player_id, valid_from) values ($1, $2, $3)", [as[who].id, id[who], since]);
    for (const who of roles) await login(as[who].page, mail(who));

    for (const m of ["load", "assessments"]) await ok("admin", "PUT", `/club/modules/${m}`, { enabled: true });
    await ok("admin", "PUT", "/club/wellness-settings", { minors: true });
    // Zwei Tests mit demselben Namen, aber eigener Auswertung: Sie dürfen nie in eine Reihe geraten.
    for (const key of ["ziel_a", "ziel_b"]) await ok("admin", "POST", "/tests/catalog", { key, name: "Zielschuss", short: "Ziel", unit: "Treffer", valueType: "count", better: "higher", group: "ice" });
    await ok("trainerA", "POST", `/teams/${id.teamA}/load/setup`, { eventTypes: ["training"] });
    await ok("mila", "PUT", `/me/wellness-consents/${id.mila}/load`, { textVersion: 2 });
  });

  test.afterAll(async () => {
    const good = rows.filter((r) => r.ok).length;
    const cell = (v: string) => v.replaceAll("|", "\\|");
    const text = [`## Zwei Saisons, ein Vorgang (#458)`, "", `Lauf ${run}${test.info().retry ? `, Wiederholung ${test.info().retry}` : ""}, ${good} von ${rows.length} Prüfungen stimmen. Nur erfundene Daten.`, "",
      "| Prüfung | Wer | Soll | Ist | |", "|---|---|---|---|---|", ...rows.map((r) => `| ${cell(r.step)} | ${r.who} | ${cell(r.want)} | ${cell(r.got)} | ${r.ok ? "stimmt" : "**weicht ab**"} |`), "",
      "„Mensch“: Das trägt jemand ein oder entscheidet es, die App leitet es nicht ab.", "", "Grenzen:", "", ...LIMITS.map((l) => `- ${l}`), ""].join("\n");
    await test.info().attach("soll-ist-protokoll.md", { body: text, contentType: "text/markdown" });
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    if (process.env.PROTOCOL) console.log(text);
    for (const a of Object.values(as)) await a.ctx.close();
    await sql.end();
  });

  test("Termin, Einladung, Zusage und Anwesenheit sind vier verschiedene Dinge", async () => {
    test.setTimeout(120_000); // Anlegen, Einladung per Mail (Versand alle 15 s) und Anwesenheit
    const coach = as.trainerA.page, family = as.mila.page;
    const start = new Date(Date.now() + 20 * 3600_000);
    await coach.goto("/me");
    await openNewEvent(coach);
    await coach.getByLabel("Art").selectOption("training");
    await coach.getByLabel("Beginn").fill(local(start));
    await coach.getByLabel("Ende").fill(local(new Date(start.getTime() + 3600_000)));
    await coach.getByLabel("Ort", { exact: true }).fill(place);
    await coach.getByRole("button", { name: /Anlegen/ }).click();
    await expect(coach).toHaveURL(HOME);
    id.event = await one("select id from events where team_id = $1", [id.teamA]);
    for (const [title, durationMin] of [["Feldspieler", 60], ["Torhüter", 30]] as const) {
      await ok("trainerA", "POST", "/training-plans", { teamId: id.teamA, eventId: id.event, title, items: [{ title: "Block", durationMin }] });
    }
    expect((await waitForMail(mail("mila"), "Neuer Termin", 40_000, place)).text).toContain("Mila");

    await family.goto("/me");
    const card = family.locator("section", { hasText: place });
    await expect(card).toContainText("Mila: Offen");
    await card.getByRole("radio", { name: "Ja" }).click();
    await expect(card).toContainText("Mila: Zugesagt");
    await ok("ole", "PUT", `/events/${id.event}/rsvp?player=${id.ole}`, { status: "yes" });
    const attendance = async () => (await ok("trainerA", "GET", `/events/${id.event}/attendance`)) as { recorded: boolean; players: { playerId: string; rsvp: string | null; status: string | null }[] };
    const before = await attendance();
    check("Eingeladen", before.players.length, 3);
    check("Zugesagt", before.players.filter((p) => p.rsvp === "yes").length, 2, "Mensch");
    check("Zusagen zählen nicht als Anwesenheit", before.recorded, false);
    check("Vor dem Beginn ist keine Anwesenheit möglich", (await send("trainerA", "PUT", `/events/${id.event}/attendance`, { entries: before.players.map((p) => ({ playerId: p.playerId, status: "present" })) })).status >= 400, true);

    await passDays(sql, id.club, 1);

    // Ole hat zugesagt und fehlt, Pia hat nicht geantwortet und ist da.
    await coach.goto(`/events/${id.event}`);
    const section = coach.getByRole("region", { name: "Anwesenheit" });
    for (const [name, status] of [["Mila", "Anwesend"], ["Ole", "Unentschuldigt"], ["Pia", "Anwesend"]] as const) {
      await section.getByRole("radiogroup", { name: new RegExp(`^Anwesenheit .*${name}`) }).getByRole("radio", { name: status, exact: true }).click();
    }
    await section.getByRole("button", { name: "Anwesenheit speichern" }).click();
    await expect(coach.getByText("Anwesenheit gespeichert: 2 von 3 da.")).toBeVisible();
    const after = (await attendance()).players;
    const state = (p: string) => { const x = after.find((y) => y.playerId === p)!; return [x.rsvp, x.status]; };
    check("Mila: Zusage, Anwesenheit", state(id.mila), ["yes", "present"], "Mensch");
    check("Ole: Zusage, Anwesenheit", state(id.ole), ["yes", "unexcused"], "Mensch");
    check("Pia: Zusage, Anwesenheit", state(id.pia), [null, "present"], "Mensch");
    check("Planminuten bei 60 und 30 Minuten nebeneinander", (await ok("trainerA", "GET", `/teams/${id.teamA}/training-report?from=${day(-2)}&to=${day(0)}`)).summary.plannedMinutes, 60);
    await coach.goto("/training?ansicht=bericht");
    await expect(coach.getByRole("list", { name: "Überblick" })).toContainText("1Stunden geplant");
  });

  test("45 Minuten mit Anstrengung 4 ergeben 180 Einheiten", async () => {
    // Derselbe Lauf wie im Server alle fünf Minuten, hier sofort.
    await promisify(execFile)("pnpm", ["--filter", "@openhockey/api", "exec", "tsx", "-e",
      "Promise.all([import('@openhockey/db'), import('./src/survey-rounds.ts')]).then(async ([d, r]) => { const { db, pool } = d.createDb(process.env.DATABASE_URL); await r.sweepSurveyRounds(db, { pushEnabled: false }); await pool.end(); })",
    ], { env: { ...process.env, DATABASE_URL: DB } });
    const items = (await ok("mila", "GET", "/me/surveys")).items as { roundId: string; kind: string }[];
    check("Abfragen nach dem Training", items.map((i) => i.kind), ["session_load"]);
    const page = as.mila.page;
    await page.goto(`/umfragen/runde/${items[0]!.roundId}`);
    const form = page.getByRole("form").first();
    await form.getByRole("radio", { name: "4", exact: true }).check();
    await expect(form.getByRole("textbox")).toHaveValue("60"); // Vorschlag aus dem Termin, tatsächlich waren es 45
    await form.getByRole("textbox").fill("45");
    await form.getByRole("button", { name: "Absenden" }).click();
    await expect(page.getByText("Schon beantwortet. Danke!")).toBeVisible();
    const sum = async (who: "mila" | "trainerA") => ((await ok(who, "GET", `/players/${id.mila}/load`)).daily as (number | null)[]).reduce<number>((a, v) => a + (v ?? 0), 0);
    check("Belastung bei der Familie", await sum("mila"), 180);
    check("Belastung beim Trainer", await sum("trainerA"), 180);
    check("Ohne Einwilligung wird niemand geführt", (await ok("trainerA", "GET", `/teams/${id.teamA}/load`)).players.map((p: { playerId: string }) => p.playerId === id.mila), [true]);
  });

  test("Ersttest ohne Netz, Gespräch und Maßnahme", async () => {
    const coach = as.trainerA.page, family = as.mila.page;
    const newDay = async (who: "trainerA" | "trainerB", teamId: string, metricKeys: string[]) => (await ok(who, "POST", "/test-days", { teamId, name: "Zielschuss", heldOn: day(0), metricKeys })).id as string;
    id.first = await newDay("trainerA", id.teamA, ["ziel_a"]);
    const other = await newDay("trainerB", id.teamB, ["ziel_b"]);
    await ok("trainerB", "PUT", `/test-days/${other}/results/${id.nele}/ziel_b/1`, { value: 17, baseRevision: 0 });

    await ok("trainerA", "PUT", `/test-days/${id.first}/results/${id.ole}/ziel_a/1`, { value: 8, baseRevision: 0 });

    await coach.goto(`/tests/${id.first}/erfassen`);
    await coach.getByLabel("Athlet").selectOption(id.mila);
    await expect(coach.getByRole("status")).toContainText("Alles gesendet");
    await as.trainerA.ctx.setOffline(true);
    await coach.getByLabel("Wert", { exact: true }).fill("10");
    await coach.getByLabel("Wert", { exact: true }).press("Tab");
    await expect(coach.getByRole("status")).toContainText("1 Wert wartet auf das Senden");
    check("Ohne Netz: Wert noch nicht auf dem Server", Number((await sql.query("select 1 from measurements where test_day_id = $1 and player_id = $2", [id.first, id.mila])).rowCount), 0);
    await as.trainerA.ctx.setOffline(false);
    await expect(coach.getByRole("status")).toContainText("Alles gesendet", { timeout: 20_000 });
    await coach.reload();
    await coach.getByLabel("Athlet").selectOption(id.mila);
    await expect(coach.getByLabel("Wert", { exact: true })).toHaveValue("10");
    check("Ersttest nach Verbinden und Neuladen", await series("trainerA", "ziel_a"), [10], "Mensch");
    await goal(9);
    await ok("trainerA", "PATCH", `/test-days/${id.first}`, { closed: true });
    check("Ersttest: Richtwert 9 erreicht", await ratings("trainerA"), [["recorded", 9, "reached", 9, "reached"]]);

    await ok("trainerA", "POST", "/assessment-criteria/suggested");
    await ok("trainerA", "POST", `/players/${id.mila}/assessments`, { teamId: id.teamA, heldOn: day(0), scores: [], strengths: "Ruhige Hand", goals: "Zwölf Treffer", staffNote: "nur intern", shared: false });
    const seen = async () => (await ok("mila", "GET", `/players/${id.mila}/assessments`)).items as Record<string, unknown>[];
    check("Gespräch vor der Freigabe bei der Familie", (await seen()).length, 0);
    await coach.goto(`/einschaetzungen/spieler/${id.mila}`);
    await coach.getByRole("button", { name: /^Einschätzung vom .* bearbeiten$/ }).click();
    await coach.getByRole("checkbox", { name: /Für Athleten und Eltern freigeben/ }).click();
    await coach.getByRole("button", { name: "Speichern" }).click();
    await expect(coach.getByText("freigegeben", { exact: true })).toBeVisible();
    check("Gespräch nach der Freigabe bei der Familie", (await seen()).map((x) => [x.goals, "staffNote" in x]), [["Zwölf Treffer", false]], "Mensch");
    await family.goto(`/einschaetzungen/spieler/${id.mila}`);
    await expect(family.getByText("Zwölf Treffer")).toBeVisible();
    await expect(family.getByText("nur intern")).toHaveCount(0);

    id.measure = (await ok("admin", "POST", "/measures", { title: "Schusstraining", kind: "camp", startsOn: day(2), endsOn: day(4), teamIds: [id.teamA] })).id;
    await ok("admin", "PUT", `/measures/${id.measure}/participants`, { playerIds: [id.mila], staff: [] });
    await family.goto(`/massnahmen/${id.measure}`);
    await family.getByRole("radiogroup", { name: "Für Mila" }).getByRole("radio", { name: "Zugesagt" }).click();
    await expect(family.getByText("1 zugesagt")).toBeVisible();
    check("Maßnahme: zugesagt", (await ok("admin", "GET", `/measures/${id.measure}`)).counts.confirmed, 1, "Mensch");

    await strangers("Saison 1", "trainerB");
  });

  /** Fremde Familie und der Trainerstab des anderen Teams kommen an nichts von Mila heran. */
  async function strangers(when: string, coach: "trainerA" | "trainerB") {
    for (const [label, who] of [["Fremde Familie", "nele"], ["Trainerstab des anderen Teams", coach]] as const) {
      for (const [what, path] of [["Tests", "tests"], ["Gespräch", "assessments"], ["Belastung", "load"], ["Auskunft", "export"]] as const) {
        check(`${when}, ${label}: ${what} gesperrt`, [403, 404].includes((await send(who, "GET", `/players/${id.mila}/${path}`)).status), true);
      }
    }
    check(`${when}, Fremde Familie: Maßnahme gesperrt`, (await send("nele", "GET", `/measures/${id.measure}`)).status, 404);
  }

  test("Saisonwechsel mit neuem Team, Nachtest und Differenz +2", async () => {
    await ok("admin", "POST", `/seasons/${id.season1}/rollover`, {
      targetSeasonId: id.season2, teams: [[id.teamA, "Team A"], [id.teamB, "Team B"]].map(([fromTeamId, name]) => ({ fromTeamId, name, ageGroup: "U15" })),
      moves: [{ playerId: id.mila, fromTeamId: id.teamA, toFromTeamId: id.teamB }],
    });
    const next = (from: string) => one("select id from teams where season_id = $1 and previous_team_id = $2", [id.season2, from]);
    id.nextA = await next(id.teamA);
    id.nextB = await next(id.teamB);
    const blocked = async () => (await send("trainerB", "GET", `/players/${id.mila}/assessments`)).status;
    check("Vor dem Saisonstart gilt das alte Team", await blocked(), 404);

    await passDays(sql, id.club, 30);

    check("Nach dem Saisonstart gilt das neue Team", await blocked(), 200);
    id.follow = (await ok("trainerB", "POST", "/test-days", { teamId: id.nextB, name: "Zielschuss", heldOn: day(0), metricKeys: ["ziel_a", "ziel_b"] })).id;
    const people = (await ok("trainerB", "GET", `/test-days/${id.follow}`)).players as { id: string }[];
    check("Am Nachtest nimmt dieselbe Athletin teil", people.some((p) => p.id === id.mila) && !people.some((p) => p.id === id.ole || p.id === id.pia), true);
    for (const [key, value] of [["ziel_a", 12], ["ziel_b", 30]] as const) await ok("trainerB", "PUT", `/test-days/${id.follow}/results/${id.mila}/${key}/1`, { value, baseRevision: 0 });
    const values = await series("mila", "ziel_a") as number[];
    check("Erst- und Nachtest", values, [10, 12], "Mensch");
    check("Differenz bei gleichem Test", values[1]! - values[0]!, 2);
    await goal(13);
    await ok("trainerB", "PATCH", `/test-days/${id.follow}`, { closed: true });
    // #321: Der Ersttest behält Richtwert 9, auch nach Saisonwechsel, Teamwechsel und neuem Richtwert 13; die heutige Bewertung steht getrennt.
    for (const who of ["mila", "trainerB"] as const) {
      check(`Bewertung am Testtag und heute (${who})`, await ratings(who), [["recorded", 9, "reached", 13, "missed"], ["recorded", 13, "missed", 13, "missed"]]);
    }
    check("Gleichnamiger anderer Test bleibt eine eigene Reihe", await series("mila", "ziel_b"), [30]);
    for (const { page } of [as.mila, as.trainerB]) {
      await page.goto(`/spieler/${id.mila}`);
      await expect(page.getByRole("region", { name: "Leistungstests" })).toContainText("+2 Treffer");
    }
    check("Trainerstab, der beim Team bleibt, sieht die Vorsaison", await series("trainerA", "ziel_a", id.ole), [8]);
    check("Aufnehmender Trainerstab sieht Erst- und Nachtest (#492)", await series("trainerB", "ziel_a"), [10, 12]);
    await strangers("Saison 2", "trainerA");
    const note = (await ok("trainerB", "GET", `/players/${id.mila}/assessments`)).items.map((x: { staffNote: string }) => x.staffNote);
    check("Die Notiz geht mit der Athletin zum neuen Trainerstab", note, ["nur intern"]);
  });

  test("Oberfläche, API und Auskunft sagen dasselbe", async () => {
    const page = as.mila.page;
    await page.goto("/konto/daten");
    const download = page.waitForEvent("download");
    await page.getByRole("region", { name: "Meine Daten" }).getByRole("button", { name: "Daten von Mila" }).click();
    const chunks: Buffer[] = [];
    for await (const c of await (await download).createReadStream()) chunks.push(c as Buffer);
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, Record<string, unknown>[]>;
    const tests = data.measurements!.filter((m) => m.category === "test").map((m) => Number(m.value)).sort((a, b) => a - b);
    check("Auskunft: Testwerte", tests, [10, 12, 30]);
    check("Auskunft: Maßstab der Bewertung", data.testRatings!.filter((r) => r.target !== null).map((r) => Number(r.target)), [9, 13]);
    check("Auskunft: Belastung", data.measurements!.filter((m) => m.source === "derived").map((m) => Number(m.value)), [180]);
    check("Auskunft: Zusage und Anwesenheit", [data.rsvps!.map((r) => r.status), data.attendance!.map((r) => r.status)], [["yes"], ["present"]]);
    check("Auskunft: Maßnahme", data.measures!.map((m) => m.status), ["confirmed"]);
    check("Auskunft: Gespräch", data.assessments!.map((a) => a.goals), ["Zwölf Treffer"]);
    check("Auskunft nennt niemand anderen", /Ole|Pia|Nele/.test(JSON.stringify(data)), false);
  });

  test("Rolle, Modul, verspäteter Wert und Widerruf", async () => {
    const coach = as.trainerB;
    const staff = (method: "PUT" | "DELETE", role: string) => ok("admin", method, `/teams/${id.nextB}/staff`, { userId: coach.id, role });
    const notes = async () => { const r = await send("trainerB", "GET", `/players/${id.mila}/assessments`); return r.status === 200 && r.body.canManage === true; };
    await staff("PUT", "team_manager");
    await staff("DELETE", "head_coach");
    check("Rolle: als Teammanager kein Gespräch mehr", await notes(), false);
    await staff("PUT", "head_coach");
    await staff("DELETE", "team_manager");
    check("Rolle: als Cheftrainer wieder", await notes(), true);

    await ok("admin", "PUT", "/club/modules/tests", { enabled: false });
    check("Modul aus: Tests gesperrt", (await send("mila", "GET", `/players/${id.mila}/tests`)).status, 404);
    await coach.page.goto(`/tests/${id.follow}`);
    await expect(coach.page.getByText("Das Modul Leistungstests ist im Verein ausgeschaltet.")).toBeVisible();
    await ok("admin", "PUT", "/club/modules/tests", { enabled: true });
    check("Modul wieder an: Werte unverändert", await series("mila", "ziel_a"), [10, 12]);

    await ok("trainerB", "PATCH", `/test-days/${id.follow}`, { closed: false });
    const slot = `/test-days/${id.follow}/results/${id.nele}/ziel_b/1`;
    await ok("trainerB", "PUT", slot, { value: 15, baseRevision: 0 });
    await ok("trainerB", "DELETE", `${slot}?revision=1`);
    check("Verspäteter Wert nach dem Leeren", (await send("trainerB", "PUT", slot, { value: 16, baseRevision: 1 })).status, 409);
    check("Das Feld bleibt leer", (await ok("trainerB", "GET", `/test-days/${id.follow}`)).results.filter((r: { playerId: string }) => r.playerId === id.nele).length, 0);

    await as.mila.page.goto("/konto/wellness");
    await as.mila.page.getByRole("checkbox", { name: /Einwilligen für Mila/ }).click();
    const dialog = as.mila.page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: /Widerrufen/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await ok("mila", "GET", `/players/${id.mila}/load`)).daily.filter((v: number | null) => v).length).toBe(0);
    const left = (await ok("mila", "GET", `/players/${id.mila}/export`)).measurements as { category: string }[];
    check("Widerruf löscht die Belastung, Tests bleiben", [left.filter((m) => m.category === "load").length, left.filter((m) => m.category === "test").length], [0, 3], "Mensch");
  });
});
