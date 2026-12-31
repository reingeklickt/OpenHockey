/** Auswahl in einer Playlist: über die Id des Clips, nicht über seine Position (#390). */
export interface Choice { id: string | null; auto: boolean }
interface Item { id: string; status: string }

const playable = <T extends Item>(items: T[]) => items.filter((i) => i.status === "ready");

/**
 * Auswahl nach dem (erneuten) Laden. Solange es den Clip gibt, bleibt er gewählt und läuft oder steht weiter wie zuvor.
 * Ist er entfallen, rückt der Clip auf seinem alten Platz nach, ohne von selbst zu starten.
 */
export function keepChoice(before: Item[], after: Item[], choice: Choice): Choice {
  const ready = playable(after);
  if (choice.id && ready.some((i) => i.id === choice.id)) return choice;
  const at = Math.max(0, playable(before).findIndex((i) => i.id === choice.id));
  return { id: ready[Math.min(at, ready.length - 1)]?.id ?? null, auto: false };
}

/** Der Clip nach diesem, in der jetzigen Reihenfolge; null am Ende. */
export function nextClip(items: Item[], id: string): string | null {
  const ready = playable(items);
  const i = ready.findIndex((x) => x.id === id);
  return i < 0 ? null : ready[i + 1]?.id ?? null;
}
