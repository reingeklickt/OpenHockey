import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { ACTION_LABELS, SENSITIVE_ACTIONS, type Action } from "@openhockey/shared";
import { clubAdminIds, enqueueSystemMail, schema as s, type Tx } from "@openhockey/db";

const ACTIONS = Object.keys(SENSITIVE_ACTIONS) as Action[];

/** Wer über Gruppen welches Recht auf sensible Daten hat, je Geltungsbereich (Team, Bereich oder ganzer Verein). Auch künftige Amtszeiten zählen. */
async function holders(tx: Tx, clubId: string) {
  const { groupMembers: m, groups: g, groupGrants: r } = s;
  const rows = await tx.selectDistinct({ userId: m.userId, action: r.action, group: g.name, teamId: g.teamId, areaId: g.areaId })
    .from(m).innerJoin(g, eq(g.id, m.groupId)).innerJoin(r, and(eq(r.groupId, g.id), or(isNull(r.functionId), eq(r.functionId, m.functionId))))
    .where(and(eq(g.clubId, clubId), inArray(r.action, ACTIONS), or(isNull(m.validTo), gt(m.validTo, new Date()))));
  return new Map(rows.map((x) => [`${x.userId}|${x.action}|${x.teamId ?? x.areaId ?? "club"}`, x]));
}

/**
 * #325: Führt eine Änderung an Gruppen aus und schickt allen Admins eine Mail, wenn dadurch jemand neu an sensible Daten kommt. Auch dem
 * Admin, der es gerade getan hat: Wird dessen Konto missbraucht, fällt es so auf. In der Transaktion des Aufrufers.
 * Nicht für den Saisonwechsel (überträgt nur vorhandene Zugriffe) und nicht für Rollen im Trainerstab (sichtbar in der Verwaltung).
 */
export async function withGrantNotice<T>(tx: Tx, clubId: string, change: () => Promise<T>): Promise<T> {
  const before = await holders(tx, clubId);
  const result = await change();
  const byUser = new Map<string, { groups: Set<string>; actions: Set<Action> }>();
  for (const [key, x] of await holders(tx, clubId)) {
    if (before.has(key)) continue;
    const e = byUser.get(x.userId) ?? { groups: new Set(), actions: new Set() };
    e.groups.add(x.group); e.actions.add(x.action as Action);
    byUser.set(x.userId, e);
  }
  if (byUser.size) {
    const admins = await clubAdminIds(tx, clubId);
    for (const [personId, e] of byUser) await enqueueSystemMail(tx, clubId, admins, "sensitive_grant", { personId, groups: [...e.groups], actions: [...e.actions] });
  }
  return result;
}

export const actionLabels = (actions: readonly string[]) => actions.map((x) => ACTION_LABELS[x as Action] ?? x);
