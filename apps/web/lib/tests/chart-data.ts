export interface ChartPoint { heldOn: string; value: number; target?: number | null; minTarget?: number | null }

/**
 * Reihen für das Diagramm (x = Testtag, Mittag UTC). Ziel- und Mindestwert gelten je Testtag (#320): Zwischen zwei Testtagen mit
 * verschiedenem Richtwert ist unbekannt, wann er wechselte. Dort steht eine Zwischenstelle ohne Wert, die Linie bekommt eine Lücke
 * statt einer Schräge. Die Werte selbst bleiben verbunden (`spanGaps` im Diagramm).
 */
export function chartData(points: readonly ChartPoint[]) {
  const xs: number[] = [], values: (number | null)[] = [], targets: (number | null)[] = [], mins: (number | null)[] = [];
  const at = (p: ChartPoint) => Date.parse(`${p.heldOn}T12:00:00Z`) / 1000;
  const target = (p: ChartPoint) => p.target ?? null, min = (p: ChartPoint) => p.minTarget ?? null;
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (prev && at(prev) < at(p) && (target(prev) !== target(p) || min(prev) !== min(p))) {
      xs.push((at(prev) + at(p)) / 2); values.push(null);
      targets.push(target(prev) === target(p) ? target(p) : null);
      mins.push(min(prev) === min(p) ? min(p) : null);
    }
    xs.push(at(p)); values.push(p.value); targets.push(target(p)); mins.push(min(p));
  });
  const any = (a: (number | null)[]) => a.some((v) => v !== null);
  return { xs, values, targets: any(targets) ? targets : null, mins: any(mins) ? mins : null, days: new Set(points.map(at)) };
}
