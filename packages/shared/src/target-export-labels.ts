/** M21 Teil C: Kopfzeile und Stufen der Soll-Ist-CSV je Sprache (Daten, keine Fehlermeldungen). */
export const TARGET_EXPORT_LABELS = {
  de: {
    header: ["Nr.", "Spieler", "Test", "Einheit", "Testtag", "Wert", "Ziel", "Mindestwert", "Stufe", "Abstand zum Ziel %"],
    verdict: { reached: "Ziel erreicht", on_track: "Mindestwert erreicht", missed: "unter Mindestwert" },
    /** Ohne Mindestwert gibt es nichts, unter dem der Wert liegen könnte. */
    missedGoal: "Ziel nicht erreicht",
  },
  en: {
    header: ["No.", "Player", "Test", "Unit", "Test day", "Value", "Goal", "Minimum", "Level", "Gap to goal %"],
    verdict: { reached: "goal reached", on_track: "minimum reached", missed: "below minimum" },
    missedGoal: "goal not reached",
  },
} as const;
