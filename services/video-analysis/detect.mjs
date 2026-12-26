// Rechnen rund um das Modell, ohne Abhängigkeiten: Bild lesen, Eingabe bauen, Ausgabe lesen. Format wie der ONNX-Export von YOLOX
// (Eingabe BGR ohne Normierung, links oben eingepasst, Rest 114; Ausgabe [1, Zellen, 5 + Klassen] vor dem Rückrechnen auf Pixel).

/** Bild im Format PPM (P6, 8 Bit), wie OpenHockey es schickt. */
export function readPpm(buf) {
  const m = /^P6\s(\d{1,5})\s(\d{1,5})\s255\s/.exec(buf.subarray(0, 32).toString("latin1"));
  if (!m) return null;
  const width = Number(m[1]), height = Number(m[2]), data = buf.subarray(m[0].length);
  return width && height && data.length === width * height * 3 ? { width, height, data } : null;
}

/** Eingabe des Modells (Kanal, Zeile, Spalte). Das Bild muss hineinpassen, OpenHockey verkleinert vorher auf die Größe aus /v1/model. */
export function toInput({ width, height, data }, w, h) {
  const out = new Float32Array(3 * w * h).fill(114);
  for (let c = 0; c < 3; c++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[c * w * h + y * w + x] = data[(y * width + x) * 3 + (2 - c)];
  return out;
}

function iou(a, b) {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1), h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - w * h);
}

/**
 * Funde aus der Ausgabe des Modells, Boxen relativ zum Bild (0 bis 1: links, oben, Breite, Höhe), beste zuerst.
 * `labels[i]` ist der Name der Klasse i oder null (Klasse wird verworfen). Doppelte Funde derselben Klasse fallen weg.
 */
export function readOutput(out, { classes, inputWidth, inputHeight, width, height, labels, minScore = 0.35, maxOverlap = 0.5 }) {
  const size = 5 + classes, found = [];
  let i = 0;
  for (const stride of [8, 16, 32]) for (let gy = 0; gy < Math.floor(inputHeight / stride); gy++) for (let gx = 0; gx < Math.floor(inputWidth / stride); gx++, i += size) {
    let best = 0;
    for (let c = 1; c < classes; c++) if (out[i + 5 + c] > out[i + 5 + best]) best = c;
    const score = out[i + 4] * out[i + 5 + best], label = labels[best];
    if (!label || score < minScore) continue;
    const cx = (out[i] + gx) * stride, cy = (out[i + 1] + gy) * stride, w = Math.exp(out[i + 2]) * stride, h = Math.exp(out[i + 3]) * stride;
    const box = { x1: Math.max(0, cx - w / 2), y1: Math.max(0, cy - h / 2), x2: Math.min(width, cx + w / 2), y2: Math.min(height, cy + h / 2) };
    if (box.x2 > box.x1 && box.y2 > box.y1) found.push({ label, score, ...box });
  }
  const keep = [];
  for (const f of found.sort((a, b) => b.score - a.score)) if (!keep.some((k) => k.label === f.label && iou(k, f) > maxOverlap)) keep.push(f);
  return keep.map((k) => ({ label: k.label, score: k.score, box: [k.x1 / width, k.y1 / height, (k.x2 - k.x1) / width, (k.y2 - k.y1) / height] }));
}
