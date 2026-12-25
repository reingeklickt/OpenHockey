import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { can } from "@openhockey/shared";
import { ClubFileConflict, ClubFileError, clubFileSchema, importClubFile, schema as s, writeWithAudit, type ClubFile, type ClubFileResult, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, pgCode, requireActor } from "./http";
import { DB } from "./tokens";

/** Vorschau ohne Passwort, Anlegen nur mit. Gleiche Grenzen wie bei jedem anderen Konto (auth.ts). */
export const clubFileBody = { file: clubFileSchema, password: z.string().min(10).max(128).optional(), apply: z.boolean() };
const needsPassword = (v: { apply: boolean; password?: string }) => !v.apply || !!v.password;
export const withPasswordRule = <T extends z.ZodType<{ apply: boolean; password?: string }>>(schema: T) => schema.refine(needsPassword, { path: ["password"], message: "Pflichtfeld fehlt" });
const bodySchema = withPasswordRule(z.object(clubFileBody).strict());

/** Bricht die Transaktion der Vorschau ab und trägt das Ergebnis hinaus. */
class Preview extends Error {
  constructor(readonly result: ClubFileResult) { super("Vorschau"); }
}

/** Vorschau oder Anlegen, für „Einstellungen“ und die Ersteinrichtung. `transact` öffnet die Transaktion zum Anlegen. */
export async function runClubFile(
  db: Db, v: { file: ClubFile; password?: string; apply: boolean }, transact: (fn: (tx: Tx) => Promise<ClubFileResult>) => Promise<ClubFileResult>,
): Promise<ClubFileResult> {
  try {
    if (!v.apply) await db.transaction(async (tx) => { throw new Preview(await importClubFile(tx, v.file, "")); });
    const hash = await hashPassword(v.password!);
    return await transact(async (tx) => {
      const r = await importClubFile(tx, v.file, hash);
      await tx.insert(s.auditLog).values({ clubId: r.clubId, actorId: null, action: "club:create", subject: { name: r.name, source: "file" } });
      return r;
    });
  } catch (e) {
    if (e instanceof Preview) return e.result;
    if (e instanceof ClubFileError) throw invalidInput(e.message);
    if (e instanceof ClubFileConflict) throw new ConflictException(e.message);
    // Regeln der Datenbank (Klasse 22 und 23: ungültige Werte, verletzte Bedingungen). Zwei gleichzeitige Uploads enden auch hier.
    if (/^2[23]/.test(pgCode(e) ?? "")) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Die Datei ist in sich nicht stimmig. Nichts angelegt."] });
    throw e;
  }
}

/**
 * Testverein aus einer Datei anlegen (docs/Testverein-Datei.md). Es entsteht immer ein eigener, neuer Verein, der eigene bleibt
 * unberührt. Was eine Datei darf und was nicht, steht in `packages/db/src/club-file.ts`. Die Vorschau läuft durch denselben Code
 * und wird zurückgerollt, damit sie nichts anderes verspricht als das Anlegen.
 */
@ApiTags("admin")
@Controller()
@UseGuards(AuthGuard, ThrottlerGuard)
export class ClubFileController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post("club/test-club-import")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 15 * 60_000 } })
  async import(@Body() body: unknown, @Req() req: any): Promise<ClubFileResult> {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(bodySchema, body);
    return runClubFile(this.db, v, (fn) => writeWithAudit(this.db, a, "club:settings", { op: "test_club_import" }, fn));
  }
}
