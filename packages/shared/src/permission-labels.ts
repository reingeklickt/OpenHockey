import { ROLE_PERMISSIONS, type Action, type Role } from "./permissions";

/** Verständliche Texte zu jeder Aktion für die Rechte-Übersicht. Als Record, damit keine Aktion fehlt. */
export const ACTION_LABELS: Readonly<Record<Action, string>> = {
  "club:settings": "Vereinseinstellungen ändern",
  "user:invite": "Personen einladen",
  "role:manage": "Rollen geben und entziehen, Personen entfernen",
  "season:manage": "Saisons anlegen und wechseln",
  "team:manage": "Teams und Trainerstab pflegen",
  "player:manage": "Athleten anlegen, ändern, importieren",
  "squad:manage": "Aufnahme, Austritt und Kader pflegen",
  "transfer:request": "Teamwechsel beantragen",
  "transfer:decide": "Über Teamwechsel entscheiden",
  "transfer:view": "Teamwechsel ins eigene Team sehen",
  "team:view": "Team sehen",
  "event:view": "Termine sehen",
  "event:create": "Termine anlegen",
  "event:update": "Termine ändern und absagen",
  "rsvp:answer": "Für Athleten zu- oder absagen",
  "rsvp:view_names": "Sehen, wer zu- und abgesagt hat",
  "helper:view": "Dienste sehen",
  "helper:signup": "Sich für Dienste eintragen",
  "helper:manage": "Dienste anlegen und verwalten",
  "carpool:offer": "Fahrten anbieten",
  "carpool:join": "Athleten in Fahrten eintragen",
  "carpool:view_riders": "Sehen, wer mitfährt",
  "player:view": "Athletenprofil sehen",
  "pass:view": "Spielerpass sehen (Verband, Nummer, Gültigkeit)",
  "availability:view": "Ausfallmeldungen sehen",
  "availability:create": "Ausfall melden",
  "privacy:export": "Datenauskunft zu einem Athleten abrufen",
  "privacy:request": "Löschung beantragen",
  "privacy:erase": "Athleten anonymisieren",
  "consent:answer": "Einwilligungen geben oder widerrufen",
  "calendar:subscribe": "Eigenes Kalender-Abo",
  "parent_access:decide": "Über den Elternzugriff entscheiden",
  "profile:sport": "Position, Rückennummer und Körpermaße pflegen",
  "profile:self": "Freigegebene Angaben selbst pflegen",
  "career:edit": "Stationen und Erfolge der Karriere pflegen",
  "contacts:view": "Kontaktliste des Teams sehen",
  "venue:manage": "Hallen und Eisflächen pflegen",
  "group:manage": "Gruppen, Funktionen und ihre Rechte pflegen",
  "org:view": "Organigramm „Wer ist wer“ sehen",
  "announcement:send": "Mitteilungen und Abstimmungen senden",
  "training:plan": "Trainingspläne und Übungen pflegen",
  "attendance:record": "Anwesenheit bestätigen",
  "attendance:view": "Anwesenheit und Trainingsberichte sehen",
  "game:manage": "Spiele, Wettbewerbe und Aufstellung pflegen",
  "game:record": "Spielereignisse erfassen und im Spielbericht korrigieren",
  "stats:view": "Statistik und Spielbericht mit allen Namen sehen",
  "metric:manage": "Wertekatalog der Statistik und den Testkatalog pflegen",
  "test:manage": "Testtage anlegen, abschließen und löschen",
  "test:record": "Testergebnisse erfassen und hochladen",
  "test:view": "Testergebnisse des Teams mit allen Namen sehen",
  "survey:manage": "Fragebögen anlegen, ändern und auswerten",
  "survey:view": "Ergebnisse der Fragebögen sehen",
  "wellness:view": "Wellness-Werte der Athleten sehen",
  "load:view": "Belastung der Athleten sehen",
  "fitness:import": "Fitnessdaten der Athleten übernehmen",
  "health:record": "Verletzungen und Behandlungen erfassen und lesen",
  "health:status": "Spielfähigkeit der Athleten sehen",
  "video:manage": "Videos hochladen und löschen, Knopfleiste pflegen",
  "video:annotate": "Videos markieren, Clips schneiden und teilen",
  "video:view": "Videos des Teams ansehen",
  "measure:manage": "Maßnahmen über mehrere Teams planen (Lehrgang, Turnier, Fahrt)",
  "partner:view": "Partner des Vereins mit Ansprechpersonen und Absprachen sehen",
  "partner:manage": "Partner des Vereins, Ansprechpersonen und Absprachen pflegen",
  "member:view": "Adressbuch des Vereins mit Mitgliedern und Anschriften sehen",
  "member:manage": "Mitglieder und Adressen anlegen und ändern",
  "member:export": "Listen aus dem Adressbuch herunterladen",
  "finance:view": "Finanzen ansehen: Rechnungen, Zahlungen und offene Posten",
  "finance:manage": "Rechnungen ausstellen, Zahlungen eintragen und Angaben für Rechnungen pflegen",
  "finance:bank": "Bankkonten des Vereins sehen und ändern",
  "assessment:manage": "Einschätzungen der Athleten schreiben, lesen und freigeben",
};

/** Reihenfolge der Rollen in der Übersicht. */
export const ROLE_ORDER: Role[] = ["admin", "squad_manager", "head_coach", "assistant_coach", "team_manager", "caretaker"];

/** Rechte-Übersicht aus dem Katalog: kann nie veralten, weil can() denselben Katalog nutzt. */
export function permissionOverview(parentProxyAgeLimit: number) {
  return {
    roles: ROLE_ORDER.map((id) => {
      const r = ROLE_PERMISSIONS[id];
      return {
        id, scope: r.scope, label: r.label, description: r.description,
        actions: (Object.keys(ACTION_LABELS) as Action[]).filter((a) => r.actions.has(a)).map((a) => ({ action: a, label: ACTION_LABELS[a] })),
      };
    }),
    /** Keine Rollen, sondern feste Regeln. */
    rules: [
      {
        id: "parent",
        label: "Eltern",
        description: `Sehen Termine, Dienste und Fahrten der Teams ihrer Kinder, sagen für ihre Kinder zu, melden Ausfälle und pflegen die vom Verein freigegebenen Angaben, soweit der Verein es bei der Einladung erlaubt. Ab ${parentProxyAgeLimit} Jahren nur noch, wenn das Kind zustimmt.`,
      },
      {
        id: "player",
        label: "Athleten mit eigenem Konto",
        description: "Sehen die Termine und die Kontaktliste ihres Teams, sagen selbst zu, melden Ausfälle, pflegen freigegebene Angaben und entscheiden ab der Altersgrenze, ob die Eltern weiter sehen und antworten dürfen.",
      },
      {
        id: "everyone",
        label: "Alle Personen des Vereins",
        description: "Eigenes Kalender-Abo, Organigramm „Wer ist wer“ (soweit freigegeben), eigene Daten abrufen und das eigene Konto löschen.",
      },
    ],
  };
}
