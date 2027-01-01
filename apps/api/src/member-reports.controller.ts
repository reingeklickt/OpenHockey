import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { asc, desc, eq } from "drizzle-orm";
import {
  AGE_GROUPS, anniversariesIn, can, figureDaySchema, figuresOn, flowOf, GENDERS, localDate, NONE, REPORT_HEADERS, reportExportSchema, reportSettingsSchema, stockReport, type ActorContext,
} from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { exportsMembers, seesMembers } from "./address-book";
import { AuthGuard } from "./auth.guard";
import { csvCell } from "./csv-import";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, requireActor } from "./http";
import { requestLocale } from "./i18n-filter";
import { federationCodes, figurePeople, saveFederationCodes, stockXml } from "./member-figures";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0] & Parameters<typeof requestLocale>[0];
const maySettings = (a: ActorContext) => can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
const NAMES = 50;

/** M27 Teil E: Mitgliederzahlen (`member:view`) und Bestandsmeldung (`member:export`), Nummern für die Meldung nur Admins. */
@ApiTags("members")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("member_reports")
export class MemberReportsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private actor(req: Request, may: (a: ActorContext) => boolean) {
    const a = requireActor(req);
    if (!may(a)) throw new ForbiddenException();
    return a;
  }

  private async setup(clubId: string) {
    const [set] = await this.db.select({ number: s.memberSettings.associationNumber }).from(s.memberSettings).where(eq(s.memberSettings.clubId, clubId));
    return { number: set?.number ?? null, codes: await federationCodes(this.db, clubId) };
  }

  /** Alles für die Seite: Zahlen zum Tag, Ein- und Austritte, Jahrestage, festgehaltene Zahlen und was für die Meldung fehlt. */
  @Get("member-figures")
  async figures(@Query("on") wanted: string | undefined, @Req() req: Request) {
    const a = this.actor(req, seesMembers);
    const today = localDate(new Date(), await clubTimezone(this.db, a.clubId)), on = wanted ? parse(figureDaySchema, wanted) : today, year = Number(on.slice(0, 4));
    const f = s.memberFigures;
    const [people, types, areas, stored, { number, codes }] = await Promise.all([
      figurePeople(this.db, a.clubId),
      this.db.select({ id: s.membershipTypes.id, name: s.membershipTypes.name }).from(s.membershipTypes).where(eq(s.membershipTypes.clubId, a.clubId)).orderBy(asc(s.membershipTypes.sort), asc(s.membershipTypes.name)),
      this.db.select({ id: s.areas.id, name: s.areas.name }).from(s.areas).where(eq(s.areas.clubId, a.clubId)).orderBy(asc(s.areas.sort), asc(s.areas.name)),
      this.db.select().from(f).where(eq(f.clubId, a.clubId)).orderBy(desc(f.year), desc(f.count), asc(f.key)),
      this.setup(a.clubId),
    ]);
    const x = figuresOn(people, on), { gaps } = stockReport(people, on, codes);
    const named = (items: { id: string; name: string }[], of: Record<string, number>) =>
      [...items.map((i) => ({ key: i.id, label: i.name as string | null, count: of[i.id] ?? 0 })), { key: NONE, label: null, count: of[NONE] ?? 0 }].filter((r) => r.count > 0);
    const fixed = (keys: readonly string[], of: Record<string, number>) => [...keys, NONE].map((key) => ({ key, label: null, count: of[key] ?? 0 })).filter((r) => r.key !== NONE || r.count > 0);
    const short = (items: { id: string; name: string }[]) => ({ count: items.length, people: items.slice(0, NAMES) });
    return {
      today, on, total: x.total, age: fixed(AGE_GROUPS, x.age), gender: fixed(GENDERS, x.gender), type: named(types, x.type), area: named(areas, x.area),
      // Für vergangene Jahre fehlen gelöschte Einträge, dafür gibt es die festgehaltenen Zahlen.
      flow: year >= Number(today.slice(0, 4)) ? flowOf(people, year) : null,
      ...anniversariesIn(people, year),
      history: [...new Set(stored.map((r) => r.year))].map((y) => ({ year: y, rows: stored.filter((r) => r.year === y).map(({ dimension, key, label, count }) => ({ dimension, key, label, count })) })),
      report: { canExport: exportsMembers(a), canEdit: maySettings(a), number: number !== null, codes: codes.size, gaps: { birthDate: short(gaps.birthDate), gender: short(gaps.gender), federation: short(gaps.federation) } },
    };
  }

  @Post("member-reports/export")
  @HttpCode(200)
  async export(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, exportsMembers);
    const { on, format, contact, checked } = parse(reportExportSchema, body);
    const { number, codes } = await this.setup(a.clubId);
    if (format === "xml" && !number) throw new ConflictException("Es fehlt die Nummer des Vereins beim Landessportbund. Ein Admin trägt sie in den Einstellungen des Moduls ein.");
    if (format === "xml" && !contact) throw invalidInput("Bitte eine Ansprechperson für Rückfragen nennen");
    const { lines, gaps } = stockReport(await figurePeople(this.db, a.clubId), on, codes);
    const missing = { birthDate: gaps.birthDate.length, gender: gaps.gender.length, federation: gaps.federation.length };
    if (!checked && Object.values(missing).some(Boolean)) throw new ConflictException("Bei einigen Mitgliedern fehlen Angaben. Bitte die Liste ansehen und bestätigen, dass die Datei trotzdem entstehen soll.");
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
    const lang = requestLocale(req) === "en" ? "en" : "de";
    const content = format === "xml" ? stockXml({ number: number!, name: club!.name, contact, lines })
      : `\uFEFF${[Object.values(REPORT_HEADERS[lang]), ...lines.map((l) => [l.kind, l.code, l.year, l.m, l.w, l.d, l.o])].map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`;
    return writeWithAudit(this.db, a, "member:export", { report: "stock", on, format, rows: lines.length, missing }, async () =>
      ({ filename: `${lang === "en" ? "membership-report" : "bestandsmeldung"}-${on}.${format}`, content, rows: lines.length }));
  }

  @Get("member-reports/settings")
  async settings(@Req() req: Request) {
    const a = this.actor(req, maySettings);
    const areas = await this.db.select({ id: s.areas.id, name: s.areas.name, code: s.areas.federationCode, archivedAt: s.areas.archivedAt }).from(s.areas).where(eq(s.areas.clubId, a.clubId)).orderBy(asc(s.areas.sort), asc(s.areas.name));
    return { associationNumber: (await this.setup(a.clubId)).number, areas: areas.filter((x) => !x.archivedAt || x.code).map(({ archivedAt: _, ...x }) => x) };
  }

  @Put("member-reports/settings")
  async saveSettings(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, maySettings);
    const { associationNumber, codes } = parse(reportSettingsSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "member-settings", form: "report" }, async (tx) => {
      await tx.insert(s.memberSettings).values({ clubId: a.clubId, associationNumber }).onConflictDoUpdate({ target: s.memberSettings.clubId, set: { associationNumber } });
      if (!(await saveFederationCodes(tx, a.clubId, codes))) throw new NotFoundException();
      return { ok: true };
    });
  }
}
