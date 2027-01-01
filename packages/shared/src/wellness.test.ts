import { describe, expect, it } from "vitest";
import { FITNESS_TEMPLATE, VITAL_TEMPLATE, testChange, consentState, mayGrantAs, wellnessDeviation, metricDefinitionSchema, RESERVED_METRIC_PREFIX, WELLNESS_TEMPLATE, wellnessQuestions, surveyQuestionSchema, MODULES, MODULE_AREAS, MODULE_IDS, areaOf, parentOf } from "./index";

const now = new Date("2026-12-20T12:00:00Z");
const minor = new Date("2012-05-01");
const adult = new Date("2000-05-01");

describe("v0.9.0 Teil E: Einwilligung", () => {
  it("Volljährige nur selbst, mit eigenem Konto", () => {
    expect(consentState({ birthDate: adult, hasAccount: false, own: false, parent: true }, true, now)).toBe("needs_account");
    expect(consentState({ birthDate: adult, hasAccount: true, own: false, parent: true }, true, now)).toBe("needs_own");
    expect(consentState({ birthDate: adult, hasAccount: true, own: true, parent: false }, false, now)).toBe("ok");
  });
  it("Minderjährige: Vereinsschalter, Eltern, mit Konto zusätzlich selbst", () => {
    expect(consentState({ birthDate: minor, hasAccount: false, own: false, parent: true }, false, now)).toBe("minors_off");
    expect(consentState({ birthDate: minor, hasAccount: false, own: false, parent: false }, true, now)).toBe("needs_parent");
    expect(consentState({ birthDate: minor, hasAccount: false, own: false, parent: true }, true, now)).toBe("ok");
    expect(consentState({ birthDate: minor, hasAccount: true, own: false, parent: true }, true, now)).toBe("needs_own");
    expect(consentState({ birthDate: minor, hasAccount: true, own: true, parent: false }, true, now)).toBe("needs_parent");
    expect(consentState({ birthDate: minor, hasAccount: true, own: true, parent: true }, true, now)).toBe("ok");
    // Geburtstag am Stichtag: ab dann volljährig.
    expect(consentState({ birthDate: new Date("2008-12-20"), hasAccount: true, own: true, parent: false }, false, now)).toBe("ok");
  });
  it("Eltern dürfen nur für Minderjährige zustimmen", () => {
    expect(mayGrantAs({ birthDate: minor }, "parent", now)).toBe(true);
    expect(mayGrantAs({ birthDate: adult }, "parent", now)).toBe(false);
    expect(mayGrantAs({ birthDate: adult }, "own", now)).toBe(true);
  });
});

describe("v0.9.0 Teil E: Vorlage", () => {
  it("gültige Messwerte mit reserviertem Präfix, Kategorie wellness", () => {
    for (const e of WELLNESS_TEMPLATE) {
      expect(metricDefinitionSchema.safeParse(e.definition).success, e.key).toBe(true);
      expect(RESERVED_METRIC_PREFIX.test(e.key)).toBe(true);
      expect(e.category).toBe("wellness");
    }
  });
  it("Fragen nur zu vorhandenen Werten und gültig", () => {
    const ids = new Map(WELLNESS_TEMPLATE.map((e, i) => [e.key, `00000000-0000-4000-8000-00000000000${i}`]));
    ids.delete("wellness_stress");
    const qs = wellnessQuestions(ids);
    expect(qs.length).toBe(5);
    for (const q of qs) expect(surveyQuestionSchema.safeParse(q).success, q.label).toBe(true);
    expect(qs.find((q) => q.type === "number")).toMatchObject({ min: 0, max: 16 });
  });
  it("Modul Wellness ist Standard aus und braucht Fragebögen", () => {
    expect(MODULES.wellness).toMatchObject({ default: false, parent: "surveys" });
    // Untermodule nur eine Ebene tief: Das Hauptmodul gibt es, und es ist selbst keins.
    for (const id of MODULE_IDS) { const p = parentOf(id); if (p) { expect(MODULE_IDS).toContain(p); expect(parentOf(p)).toBeNull(); } expect(MODULE_AREAS).toContain(areaOf(id)); }
  });
});

describe("v0.9.0 Teil F: Abweichung vom eigenen Mittel", () => {
  // #281: Weder ein niedrigerer noch ein höherer Ruhepuls gilt als besser, auffällig ist nur die Abweichung vom eigenen Wert.
  it("Ruhepuls: kein „besser“, Abweichung in beide Richtungen nur ungewöhnlich", () => {
    const pulse = [...FITNESS_TEMPLATE, ...VITAL_TEMPLATE].filter((e) => e.key.endsWith("resting_hr"));
    expect(pulse.map((e) => [e.key, e.better])).toEqual([["wellness_resting_hr", "none"], ["vital_resting_hr", "none"]]);
    expect(VITAL_TEMPLATE.every((e) => e.better === "none")).toBe(true);
    const own = [58, 60, 59, 61, 60, 59];
    for (const { better } of pulse) {
      expect(wellnessDeviation(own, 50, better)).toBe("unusual");
      expect(wellnessDeviation(own, 70, better)).toBe("unusual");
      expect(wellnessDeviation(own, 60, better)).toBeNull();
      expect(testChange(50, 60, better)).toMatchObject({ diff: -10, trend: "neutral" });
    }
  });
  it("zu wenig Werte: kein Urteil", () => {
    expect(wellnessDeviation([3, 3, 3, 3], 1, "higher")).toBeNull();
  });
  it("mindestens eine Stufe und eine Standardabweichung", () => {
    const h = [4, 4, 4, 4, 4, 4];
    expect(wellnessDeviation(h, 4, "higher")).toBeNull();
    expect(wellnessDeviation(h, 3, "higher")).toBe("worse");
    expect(wellnessDeviation(h, 5, "higher")).toBe("better");
    expect(wellnessDeviation(h, 3, "lower")).toBe("better");
    expect(wellnessDeviation(h, 3, "none")).toBe("unusual");
    // Stark schwankende Werte: eine Stufe reicht nicht.
    expect(wellnessDeviation([1, 5, 1, 5, 1, 5], 2, "higher")).toBeNull();
    expect(wellnessDeviation([7, 8, 7, 8, 7, 8], 6, "none", 1)).toBe("unusual");
  });
});
