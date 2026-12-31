export interface Mark { id: string; atMs: number; title: string }
export interface MarkGroup {
  marks: Mark[];
  /** Mitte der Taste in px, so weit vom Rand, dass sie nicht übersteht. */
  center: number;
  /** Mitte des sichtbaren Punkts, gemessen von der linken Kante der Taste. */
  dot: number;
}

/** Tippfläche nach DESIGN.md und Durchmesser des Punkts. */
const TARGET = 44, DOT = 16;

/** #388: Marker einer Spur zu Tasten von 44 px, die sich nicht überdecken. Wer näher am Vorgänger liegt, kommt in dessen Gruppe. */
export function groupMarks(marks: Mark[], durationMs: number, width: number): MarkGroup[] {
  if (width < TARGET) return [];
  const clamp = (x: number, edge: number) => Math.min(width - edge, Math.max(edge, x));
  const out: MarkGroup[] = [];
  for (const m of [...marks].sort((a, b) => a.atMs - b.atMs)) {
    const x = (m.atMs / Math.max(1, durationMs)) * width;
    const center = clamp(x, TARGET / 2);
    const prev = out[out.length - 1];
    if (prev && center - prev.center < TARGET) prev.marks.push(m);
    else out.push({ marks: [m], center, dot: clamp(x, DOT / 2) - center + TARGET / 2 });
  }
  return out;
}
