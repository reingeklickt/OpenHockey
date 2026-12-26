import { tx } from "./locale";

/** Text einer ausgewählten Datei. Ist sie inzwischen weg, verschoben oder gesperrt, kommt eine verständliche Meldung statt der des Browsers (#265). */
export async function readText(file: File): Promise<string> {
  try { return await file.text(); } catch { throw new Error(tx()("fehler.dateiLesen")); }
}
