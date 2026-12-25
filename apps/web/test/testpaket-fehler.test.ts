import { describe, expect, it } from "vitest";
import { ApiError, errorText } from "../lib/api";
import { isTestPackage, packageErrorText } from "../lib/tests/packageError";

const content = {
  format: "openhockey-testpaket", version: 1, name: "Probe",
  tests: [{ key: "probe_lauf", name: "Probelauf" }, { key: "test_plank", existing: true }],
  programs: [{ key: "kinder", name: "Probe Kinder" }],
  targets: [{ test: "probe_lauf", ageFrom: 9, ageTo: 10 }, { test: "test_plank", ageFrom: 13, ageTo: 14 }],
};
/** Fehler, wie `api()` ihn aus der Antwort des Servers baut. */
const failed = (...details: string[]) => new ApiError(400, errorText(400, "Bitte Eingaben prüfen.", null, details), { details });

describe("Fehler im Testpaket (QA 25.12.)", () => {
  it("nennt den Eintrag der Datei statt nur den Grund", () => {
    expect(packageErrorText(failed("package.targets.1.value: Ungültiger Wert"), content)).toBe("Bitte Eingaben prüfen: test_plank 13–14: Ungültiger Wert");
    expect(packageErrorText(failed("package.tests.0.ageTo: Alter von und Alter bis gehören zusammen"), content)).toBe("Bitte Eingaben prüfen: Probelauf: Alter von und Alter bis gehören zusammen");
    expect(packageErrorText(failed("package.programs.0: Unbekannte Felder"), content)).toBe("Bitte Eingaben prüfen: Probe Kinder: Unbekannte Felder");
  });
  it("behält den Test bei fachlichen Fehlern des Servers", () => {
    expect(packageErrorText(failed("probe_lauf: Richtwert 9–10: Mindestwert muss über dem Zielwert liegen"), content))
      .toBe("Bitte Eingaben prüfen: Probelauf: Richtwert 9–10: Mindestwert muss über dem Zielwert liegen");
  });
  it("lässt andere Fehler unverändert", () => {
    expect(packageErrorText(new ApiError(403, "Kein Recht"), content)).toBe("Kein Recht");
    expect(packageErrorText(failed("Unbekannter Test: gibts_nicht"), content)).toBe("Bitte Eingaben prüfen: Unbekannter Test: gibts_nicht");
  });
  it("erkennt andere Dateien", () => {
    expect(isTestPackage(content)).toBe(true);
    for (const x of [null, 5, [], {}, { format: "openhockey-testverein" }]) expect(isTestPackage(x)).toBe(false);
  });
});
