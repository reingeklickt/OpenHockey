/** M21 Teil C: Kopfzeile und Stufen der Soll-Ist-CSV je Sprache (Daten, keine Fehlermeldungen). */
export const TARGET_EXPORT_LABELS = {
  de: {
    header: ["Nr.", "Athlet", "Test", "Einheit", "Testtag", "Wert",
      "Ziel am Testtag", "Mindestwert am Testtag", "Stufe am Testtag", "Abstand am Testtag %", "Bewertung am Testtag", "Alter am Testtag", "Altersregel am Testtag", "Position am Testtag", "Bereich am Testtag",
      "Ziel heute", "Mindestwert heute", "Stufe heute", "Abstand heute %", "Alter heutiger Maßstab", "Altersregel heute", "Position heute", "Bereich heute"],
    /** #321: Stand der Bewertung am Testtag. */
    state: { recorded: "festgehalten", provisional: "vorläufig, Testtag offen", unknown: "ursprüngliche Bewertung unbekannt" },
    corrected: "berichtigt", noTarget: "damals kein Richtwert",
    ageBasis: { class: "Jahrgang", day: "Alter am Testtag" }, position: { skater: "Feldspieler", goalie: "Torhüter" },
    verdict: { reached: "Ziel erreicht", on_track: "Mindestwert erreicht", missed: "unter Mindestwert" },
    /** Ohne Mindestwert gibt es nichts, unter dem der Wert liegen könnte. */
    missedGoal: "Ziel nicht erreicht",
  },
  en: {
    header: ["No.", "Athlete", "Test", "Unit", "Test day", "Value",
      "Goal on test day", "Minimum on test day", "Level on test day", "Gap on test day %", "Rating on test day", "Age on test day", "Age rule on test day", "Position on test day", "Department on test day",
      "Goal today", "Minimum today", "Level today", "Gap today %", "Age for today's yardstick", "Age rule today", "Position today", "Department today"],
    state: { recorded: "recorded", provisional: "provisional, test day open", unknown: "original rating unknown" },
    corrected: "corrected", noTarget: "no target at the time",
    ageBasis: { class: "birth year", day: "age on test day" }, position: { skater: "Skater", goalie: "Goalie" },
    verdict: { reached: "goal reached", on_track: "minimum reached", missed: "below minimum" },
    missedGoal: "goal not reached",
  },
} as const;
