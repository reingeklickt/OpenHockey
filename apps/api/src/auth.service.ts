import { Inject, Injectable } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { schema as s, type Db } from "@openhockey/db";
import { DB } from "./tokens";

const SESSION_DAYS = 14;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
// Verhindert Zeitunterschiede zwischen "Nutzer unbekannt" und "Passwort falsch".
const DUMMY_HASH = hash("kein-echtes-passwort");

// Explizites @Inject überall: tsx (Start im Betrieb) erzeugt keine Decorator-Metadaten.
@Injectable()
export class AuthService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async login(email: string, password: string): Promise<{ token: string; expiresAt: Date } | null> {
    const [user] = await this.db.select().from(s.users).where(sql`lower(${s.users.email}) = lower(${email})`);
    const ok = await verify(user?.passwordHash ?? (await DUMMY_HASH), password).catch(() => false);
    if (!user || !user.passwordHash || !ok) return null;
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
    await this.db.insert(s.sessions).values({ id: hashToken(token), userId: user.id, expiresAt });
    return { token, expiresAt };
  }

  async userForToken(token: string) {
    const [row] = await this.db
      .select({ user: s.users })
      .from(s.sessions)
      .innerJoin(s.users, eq(s.users.id, s.sessions.userId))
      .where(and(eq(s.sessions.id, hashToken(token)), gt(s.sessions.expiresAt, new Date())));
    return row?.user ?? null;
  }

  async logout(token: string) {
    await this.db.delete(s.sessions).where(eq(s.sessions.id, hashToken(token)));
  }
}
