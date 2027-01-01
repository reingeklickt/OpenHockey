/**
 * M11 Modulkatalog: die eine Liste der Fachbereiche. Ein neues Modul ist eine Zeile hier (plus Navigation und Tests),
 * kein Umbau am Kern. Ob ein Modul im Verein an ist, steht in `club_modules`; fehlt die Zeile, gilt `default`.
 *
 * - `always`: Grundmodul, ohne das kein Verein arbeiten kann (docs/Grundmodule.md), nicht abschaltbar.
 * - `planned`: kommt später, erscheint als „bald“ (Navigation, Einstellungen), ohne Schalter.
 * - `tables`: Tabellen, die zum Modul gehören. Der Datenschutz-Test prüft, dass jede davon im Löschkonzept steht
 *   (Auskunft, Austritt, Löschen müssen jedes Modul kennen).
 * - `area`: Bereich, unter dem ein Hauptmodul in der Verwaltung steht (nur Anzeige). Untermodule stehen bei ihrem Hauptmodul.
 * - `parent`: Untermodul. Es lässt sich nur einschalten, solange sein Hauptmodul an ist, und steht in der Verwaltung darunter.
 *   Nur eine Ebene: Ein Hauptmodul ist nie selbst Untermodul.
 *
 * Ausschalten löscht nichts: Daten bleiben, nur Seiten und Endpunkte verschwinden (API antwortet 404).
 */
export const MODULE_AREAS = ["base", "club", "team", "sport", "performance", "equipment"] as const;
export type ModuleArea = (typeof MODULE_AREAS)[number];

export interface ModuleDef {
  area?: ModuleArea;
  name: string;
  description: string;
  always?: true;
  planned?: true;
  default?: boolean;
  parent?: string;
  tables?: readonly string[];
}

export const MODULES = {
  people: {
    area: "base",
    name: "Personen, Rollen und Anmeldung",
    description: "Konten, Einladungen, Rollen im Verein, Eltern mit ihren Kindern und der zweite Faktor.",
    always: true,
  },
  squads: {
    area: "base",
    name: "Teams, Athleten und Saison",
    description: "Saisons, Teams mit Trainerstab, Athleten mit Profil und Kader, Saisonwechsel und Import.",
    always: true,
  },
  transfers: {
    name: "Teamwechsel",
    description: "Der Trainerstab beantragt einen Teamwechsel, Kaderverantwortliche entscheiden. Ohne dieses Modul ändern Kaderverantwortliche den Kader direkt in den Stammdaten.",
    default: true,
    parent: "squads",
    tables: ["transfer_requests"],
  },
  core: {
    area: "base",
    name: "Termine und Zusagen",
    description: "Termine planen, zu- und absagen, Ausfälle melden, Kalender und Erinnerungen.",
    always: true,
  },
  duties: {
    name: "Helferdienste",
    description: "Dienste am Termin wie Zeitnahme oder Kabine: eintragen, tauschen und an offene Dienste erinnern.",
    default: true,
    parent: "core",
    tables: ["helper_tasks", "helper_signups"],
  },
  carpools: {
    name: "Fahrgemeinschaften",
    description: "Familien bieten am Termin freie Plätze im Auto an und fahren zusammen.",
    default: true,
    parent: "core",
    tables: ["carpools", "carpool_riders"],
  },
  notify: {
    area: "base",
    name: "Benachrichtigungen",
    description: "E-Mail und Push. Jede Person bestimmt unter „Mein Konto“ selbst, was sie bekommt.",
    always: true,
  },
  privacy: {
    area: "base",
    name: "Datenschutz und Protokoll",
    description: "Einwilligungen, Auskunft, Löschen und das Protokoll der Verwaltung.",
    always: true,
  },
  values: {
    area: "base",
    name: "Werte und Messungen",
    description: "Gemeinsamer Wertekatalog und Messwerte für Spiele, Tests und Körpermaße (Kern, damit Körpermaße und Tests auch ohne das Modul Spiele laufen).",
    always: true,
    tables: ["metric_definitions", "measurements"],
  },
  contacts: {
    area: "club",
    name: "Kontaktliste",
    description: "Jedes Team sieht die Kontaktwege, die Personen selbst freigegeben haben.",
    default: true,
    tables: ["person_profiles"],
  },
  venues: {
    area: "equipment",
    name: "Hallen und Eiszeiten",
    description: "Hallen als Ressource mit Belegung, Warnung bei Überschneidung, Eiszeiten je Team.",
    default: true,
    tables: ["venues", "ice_slots"],
  },
  calendar_feed: {
    area: "team",
    name: "Kalender-Abo",
    description: "Persönlicher Abo-Link für Kalender-Apps. Erst nach eigener Datenschutzprüfung einschalten.",
    default: false,
    tables: ["calendar_feeds"],
  },
  groups: {
    area: "club",
    name: "Gruppen und Organigramm",
    description: "Gruppen wie Vorstand oder Elternrat mit Funktionen, Amtszeiten und Rechten, dazu die Übersicht „Wer ist wer“.",
    default: true,
    tables: ["groups", "group_functions", "group_members", "group_grants"],
  },
  announcements: {
    area: "club",
    name: "Mitteilungen und Abstimmungen",
    description: "Mitteilungen an Teams, Gruppen oder den ganzen Verein, mit Gelesen-Status und optionaler Abstimmung.",
    default: true,
    tables: ["announcements", "announcement_targets", "announcement_reads", "poll_options", "poll_ballots", "poll_votes", "poll_reminder_runs"],
  },
  training: {
    area: "sport",
    name: "Training",
    description: "Übungskatalog, Trainingspläne für Team, Teilgruppe oder Einzelne, Anwesenheit aus den Zusagen und Berichte.",
    default: true,
    tables: ["exercises", "exercise_images", "training_plans", "training_plan_items", "training_plan_players", "attendance"],
  },
  games: {
    area: "sport",
    name: "Spiele und Statistik",
    description: "Wettbewerbe, Spiele am Termin mit Gegner und Ergebnis, Spielvorbereitung, Aufstellung mit Reihen, Live-Erfassung an der Bande, Spielbericht und Statistik.",
    default: true,
    tables: ["competitions", "games", "game_lineups", "game_events", "game_event_players", "team_stat_settings", "game_preps"],
  },
  tests: {
    area: "performance",
    name: "Leistungstests",
    description: "Testkatalog mit Vorlagen für typische Eishockey-Tests, Testtage mit Erfassung am Handy und Ergebnisse im Verlauf.",
    default: true,
    tables: ["test_days", "test_day_metrics", "test_programs", "test_program_metrics"],
  },
  vital: {
    name: "Körper- und Vitalwerte",
    description: "Körperfett, Muskelmasse, Ruhepuls, Blutdruck und höchster Puls am Testtag. Gesundheitsdaten: nur mit Einwilligung, erst ab 14 Jahren, sehen nur Athleten, Eltern und Trainerstab, jeder Lesezugriff im Protokoll. Vor dem Einsatz rechtlich prüfen lassen.",
    default: false,
    parent: "tests",
    tables: ["vital_access_log"],
  },
  surveys: {
    area: "team",
    name: "Fragebögen",
    description: "Fragebögen an ein Team oder eine Teilgruppe, einmalig, täglich, wöchentlich oder nach Training und Spiel, auch anonym, mit Erinnerung und Auswertung.",
    default: true,
    tables: ["surveys", "survey_questions", "survey_rounds", "survey_responses", "survey_answers"],
  },
  wellness: {
    name: "Wellness",
    description: "Täglicher Check-in (Schlaf, Frische, Muskelkater, Stress, Stimmung) als Messwerte. Nur mit Einwilligung, lesen nur Cheftrainer und Co-Trainer.",
    default: false,
    parent: "surveys",
    tables: ["sensitive_access_log"],
  },
  load: {
    name: "Belastung",
    description: "Nach Training und Spiel Anstrengung und Minuten abfragen, daraus Belastung je Einheit und das Verhältnis akut zu chronisch. Nur mit Einwilligung.",
    default: false,
    parent: "surveys",
    tables: ["load_settings"],
  },
  fitness: {
    area: "performance",
    name: "Fitnessdaten",
    description: "Werte von Uhr oder App als Datei oder vom Konto beim Anbieter übernehmen (Minuten, Anstrengung, Belastung, Ruhepuls, Schlaf). Nur mit Einwilligung je Quelle; braucht Wellness oder Belastung.",
    default: false,
    tables: ["fitness_providers", "fitness_connections", "fitness_oauth_states"],
  },
  health: {
    area: "performance",
    name: "Gesundheit",
    description: "Verletzungen, Behandlungen und Spielfähigkeit. Details nur für ausdrücklich Berechtigte (z. B. Physio) mit Einwilligung, jeder Lesezugriff im Protokoll; der Trainerstab sieht nur die Spielfähigkeit. Vor dem Einsatz rechtlich prüfen lassen.",
    default: false,
    tables: ["health_records", "health_treatments", "player_fitness_status", "health_access_log"],
  },
  video: {
    name: "Video",
    description: "Spielvideos hochladen, abspielen, markieren, Clips schneiden und mit Team, Gruppe oder Athleten teilen. Braucht Speicherplatz und den Video-Dienst (siehe Betrieb). Vor dem Einsatz rechtlich prüfen lassen.",
    default: false,
    parent: "games",
    tables: ["videos", "video_markers", "video_marker_players", "video_drawings", "video_buttons", "video_clips", "video_playlists", "video_playlist_items", "video_comments", "video_shares"],
  },
  connections: {
    name: "Anschlüsse",
    description: "Spielplan und Ergebnisse aus dem System des Verbands abrufen. Alles kommt als Vorschlag, den der Trainerstab bestätigt. Braucht Zugangsdaten vom Verband.",
    default: false,
    parent: "games",
    tables: ["connections", "connection_team_links", "connection_game_links"],
  },
  measures: {
    area: "team",
    name: "Maßnahmen",
    description: "Lehrgänge, Turniere und Fahrten über mehrere Teams: Zeitraum, Teilnehmer aus Athleten und Trainerstab, eigene Termine und eine Aufgabenliste mit Verantwortlichen.",
    default: true,
    tables: ["measures", "measure_teams", "measure_participants", "measure_events", "measure_tasks"],
  },
  partners: {
    area: "club",
    name: "Partner",
    description: "Externe Partner des Vereins wie Physiopraxis, Hallenbetreiber oder Kooperationsverein, mit Ansprechpersonen und Absprachen, verknüpft mit Gruppen und Hallen.",
    default: false,
    tables: ["partners", "partner_contacts", "partner_agreements"],
  },
  members: {
    area: "club",
    name: "Mitglieder und Adressen",
    description: "Adressbuch des Vereins: Mitglieder mit Zeiträumen und Abteilungen, Familien, Sorgeberechtigte, Spender, Sponsoren und Lieferanten, dazu eigene Felder.",
    default: false,
    tables: ["address_entries", "families", "club_memberships", "membership_areas", "membership_types", "entry_guardians", "address_labels", "entry_labels", "entry_fields", "member_settings", "entry_lists"],
  },
  member_area: {
    name: "Mitgliederbereich",
    description: "Mitglieder und Eltern von Mitgliedern unter 18 bekommen auf Einladung ein Konto, sehen ihre Angaben, ändern Anschrift und Kontakt selbst und stellen Anträge, auch auf Austritt.",
    default: false,
    parent: "members",
    tables: ["member_requests", "consent_purposes", "entry_consents"],
  },
  member_applications: {
    name: "Aufnahmeantrag",
    description: "Mitglied werden über ein Online-Formular mit Link und QR-Code. Alle Beteiligten bestätigen per E-Mail, bei Kindern die Sorgeberechtigten. Danach entscheidet die Geschäftsstelle.",
    default: false,
    parent: "members",
    tables: ["member_applications", "application_confirmations", "application_texts", "entry_applications"],
  },
  member_reports: {
    name: "Zahlen und Bestandsmeldung",
    description: "Mitgliederzahlen zu jedem Stichtag, Ein- und Austritte, runde Geburtstage und Jubiläen, dazu die jährliche Bestandsmeldung an den Landessportbund als Datei.",
    default: false,
    parent: "members",
    tables: ["member_figures"],
  },
  finance: {
    area: "club",
    name: "Finanzen",
    description: "Kern für Rechnungen und später Beiträge, Bank und Buchhaltung: Angaben des Vereins, Zahler und Empfänger, offene Posten, Zahlungen und Belege mit gesetzlichen Aufbewahrungsfristen. Keine Steuerberatung.",
    default: false,
    tables: ["finance_settings", "fiscal_years", "finance_tax_status", "finance_parties", "finance_categories", "money_accounts", "number_series", "claims", "claim_lines", "claim_adjustments", "payments", "payment_allocations", "finance_files", "finance_log", "finance_requests"],
  },
  invoices: {
    name: "Rechnungen",
    description: "Rechnungen schreiben, mit fortlaufender Nummer ausstellen, als PDF laden, Zahlungen eintragen und stornieren.",
    default: false,
    parent: "finance",
    tables: ["invoices", "invoice_lines"],
  },
  dues: { name: "Beiträge", description: "Beiträge nach Regeln berechnen und festsetzen.", planned: true, parent: "finance" },
  direct_debit: { name: "Lastschrift", description: "Beiträge und Rechnungen per Lastschrift einziehen.", planned: true, parent: "finance" },
  bank_import: { name: "Kontoauszug", description: "Kontoauszüge einlesen und Zahlungen zuordnen.", planned: true, parent: "finance" },
  accounting: { name: "Buchhaltung", description: "Doppelte Buchführung mit Belegen, Auswertungen und Jahresabschluss.", planned: true, parent: "finance" },
  assessments: {
    area: "performance",
    name: "Einschätzungen",
    description: "Der Trainerstab hält fest, wo ein Athlet steht: Punkte zu Kriterien, die der Verein selbst festlegt, dazu Stärken und nächste Ziele. Die Familie sieht nur, was freigegeben ist.",
    default: false,
    tables: ["assessment_criteria", "assessments", "assessment_scores"],
  },
  office: {
    area: "club",
    name: "Vereinskonto",
    description: "Google Workspace oder Microsoft 365 des Vereins anbinden. Der Verein richtet den Zugang dort selbst ein und braucht mit dem Anbieter einen Vertrag zur Auftragsverarbeitung.",
    default: false,
    tables: ["office_accounts"],
  },
  office_login: {
    name: "Anmeldung mit dem Vereinskonto",
    description: "Wer ein Konto beim Anbieter des Vereins hat, verknüpft es selbst und meldet sich damit an. Gilt nur für diesen Verein und 24 Stunden, der zweite Faktor bleibt, das Passwort funktioniert weiter.",
    default: false,
    parent: "office",
    tables: ["office_identities", "office_states", "office_pending_sign_ins"],
  },
  office_calendar: {
    name: "Vereinskalender beim Anbieter",
    description: "OpenHockey legt im Google- oder Microsoft-Kalender des Vereins einen eigenen Kalender an und hält dort die Termine aller Teams aktuell. Ohne Namen, Notizen und Zusagen.",
    default: false,
    parent: "office",
    tables: ["office_calendars", "office_calendar_events"],
  },
  scouting: { area: "sport", name: "Scouting", description: "Sichtung und Beobachtung.", planned: true },
} as const satisfies Record<string, ModuleDef>;

export type ModuleId = keyof typeof MODULES;
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];

/** #324: Bereiche mit Gesundheits- und Belastungsdaten. Ist einer an, brauchen Admins und alle mit Zugriff den zweiten Faktor. */
export const SENSITIVE_MODULES = ["wellness", "load", "fitness", "health", "vital"] as const satisfies readonly ModuleId[];
export const isSensitiveModule = (id: ModuleId) => (SENSITIVE_MODULES as readonly ModuleId[]).includes(id);

/**
 * M27 (F2): Ist einer dieser Bereiche an, brauchen Admins und alle mit Rechten darin den zweiten Faktor. Das Adressbuch gehört dazu (Anschriften
 * des ganzen Vereins), ist aber kein Bereich mit Gesundheitsdaten: An `SENSITIVE_MODULES` hängen auch Einwilligung und Zugriffsprotokoll.
 */
export const MFA_MODULES = [...SENSITIVE_MODULES, "members", "finance"] as const satisfies readonly ModuleId[];
export const isMfaModule = (id: ModuleId) => (MFA_MODULES as readonly ModuleId[]).includes(id);

const def = (id: ModuleId): ModuleDef => MODULES[id];

export function isModuleId(id: string): id is ModuleId {
  return Object.prototype.hasOwnProperty.call(MODULES, id);
}

/** Abschaltbar = weder Grundmodul noch geplant. */
export function isSwitchable(id: ModuleId): boolean {
  return !def(id).always && !def(id).planned;
}

/**
 * Aktive Module eines Vereins aus den gespeicherten Schaltern. Unbekannte Ids (umbenannt, entfernt) zählen nicht.
 * Geplante Module sind nie aktiv, Grundmodule immer. Ist das Hauptmodul aus, ist es auch das Untermodul.
 */
export function activeModules(stored: { moduleId: string; enabled: boolean }[]): Set<ModuleId> {
  const byId = new Map(stored.filter((r) => isModuleId(r.moduleId)).map((r) => [r.moduleId as ModuleId, r.enabled]));
  const on = new Set<ModuleId>();
  for (const id of MODULE_IDS) {
    const d = def(id);
    if (d.planned) continue;
    if (d.always || (byId.get(id) ?? d.default ?? false)) on.add(id);
  }
  for (const id of [...on]) { const p = parentOf(id); if (p && !on.has(p)) on.delete(id); }
  return on;
}

/** Hauptmodul eines Untermoduls, sonst `null`. */
export const parentOf = (id: ModuleId): ModuleId | null => (def(id).parent as ModuleId | undefined) ?? null;

/** Bereich eines Moduls in der Verwaltung; ein Untermodul steht im Bereich seines Hauptmoduls. */
export const areaOf = (id: ModuleId): ModuleArea => def(parentOf(id) ?? id).area!;

/** Untermodule von `id` (für die Verwaltung und für 409 beim Ausschalten). */
export const submodulesOf = (id: ModuleId): ModuleId[] => MODULE_IDS.filter((m) => parentOf(m) === id);
