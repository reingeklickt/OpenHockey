import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { createDb } from "@openhockey/db";
import { createAuth } from "./auth";
import { ClubRemindersController, HealthController, MeController } from "./app.controller";
import { CalendarFeedController, CalendarSettingsController, FEED_FETCH_LIMIT, FEED_FETCH_WINDOW_MS } from "./calendar.controller";
import { hashToken, isTokenFormat } from "./secret-token";
import { AuthGuard } from "./auth.guard";
import { loadConfig, type Config } from "./config";
import { ClubFileController } from "./club-file.controller";
import { DataImportController } from "./data-import.controller";
import { FirstRunController } from "./first-run.controller";
import { AdminController, InvitationsController } from "./admin.controller";
import { AdminCenterController } from "./admin-center.controller";
import { EventsController } from "./events.controller";
import { SubgroupsController } from "./subgroups.controller";
import { ViewsController } from "./views.controller";
import { RosterExportController } from "./roster-export.controller";
import { MeasuresController } from "./measures.controller";
import { AddressEntriesController } from "./address-entries.controller";
import { AddressListsController } from "./address-lists.controller";
import { FinanceController } from "./finance.controller";
import { InvoicesController } from "./invoices.controller";
import { MemberApplicationsController } from "./member-applications.controller";
import { MemberReportsController } from "./member-reports.controller";
import { PublicApplicationsController } from "./public-applications.controller";
import { MemberAreaController } from "./member-area.controller";
import { MemberRequestsController } from "./member-requests.controller";
import { MemberSettingsController } from "./member-settings.controller";
import { PartnersController } from "./partners.controller";
import { AssessmentsController } from "./assessments.controller";
import { GamePrepController } from "./game-prep.controller";
import { AvailabilityController } from "./availability.controller";
import { HelpersController } from "./helpers.controller";
import { CarpoolsController } from "./carpools.controller";
import { TransfersController } from "./transfers.controller";
import { PushController } from "./push.controller";
import { CareerController } from "./career.controller";
import { ClubDataController } from "./clubdata.controller";
import { RolloverController } from "./rollover.controller";
import { PrivacyController } from "./privacy.controller";
import { ProfilesController } from "./profiles.controller";
import { VenuesController } from "./venues.controller";
import { ModulesController } from "./modules";
import { GroupsController } from "./groups.controller";
import { OrganigrammController } from "./organigramm.controller";
import { AnnouncementsController } from "./announcements.controller";
import { SearchController } from "./search.controller";
import { TrainingController } from "./training.controller";
import { AttendanceController } from "./attendance.controller";
import { GamesController } from "./games.controller";
import { GameEventsController, LIVE_WRITE_LIMIT } from "./game-events.controller";
import { StatsController } from "./stats.controller";
import { MetricsController } from "./metrics.controller";
import { TestsController } from "./tests.controller";
import { TestDaysController } from "./test-days.controller";
import { TestResultsController } from "./test-results.controller";
import { VitalsController } from "./vitals.controller";
import { TestPackagesController } from "./test-packages.controller";
import { TestProgramsController } from "./test-programs.controller";
import { SurveysController } from "./surveys.controller";
import { WellnessController } from "./wellness.controller";
import { LoadController } from "./load.controller";
import { FitnessController } from "./fitness.controller";
import { ExtensionApiController, ExtensionGuard, ExtensionsController } from "./extensions.controller";
import { ExtensionEvents, loadExtensions } from "./extensions";
import { FitnessCloudController } from "./fitness-cloud.controller";
import { ConnectionSync } from "./connection-sync";
import { connectionProviders } from "./adapters/connections";
import { OfficeCalendarSync } from "./office-calendar";
import { OfficeCalendarController } from "./office-calendar.controller";
import { officeProviders } from "./adapters/office/oidc";
import { MyOfficeController, OfficeSettingsController, OfficeSignInController } from "./office.controller";
import { ConnectionsController } from "./connections.controller";
import { ProposalsController } from "./proposals.controller";
import { FitnessSync, type FitnessClouds } from "./fitness-sync";
import { polarCloud } from "./adapters/fitness-polar";
import { PlayerHealthController } from "./player-health.controller";
import { VideoController, VideoFilesController } from "./video.controller";
import { videoStorageFrom } from "./video-storage";
import { createPushSender } from "./push";
import { NotificationWorker } from "./notifications";
import { createMailer } from "./mailer";
import { RoleSwitchController } from "./role-switch.controller";
import { TwoFactorController } from "./two-factor";
import { AUTH, CONFIG, CONNECTION_PROVIDERS, CONNECTION_SYNC, DB, EXTENSION_EVENTS, EXTENSIONS, FITNESS_CLOUDS, FITNESS_SYNC, MAILER, OFFICE_CALENDAR, OFFICE_PROVIDERS, PUSH_SENDER, VIDEO_STORAGE } from "./tokens";

/** Passwortabfrage in der Sitzung (Konto löschen, zweiter Faktor): höchstens 5 Versuche je Konto in 15 Minuten. */
export const PASSWORD_CHECK_LIMIT = 5;
export const PASSWORD_CHECK_WINDOW_MS = 15 * 60_000;

export function appModule(config: Config = loadConfig()) {
  const { db } = createDb(config.DATABASE_URL);
  const mailer = createMailer(config);
  const office = officeProviders(config.OFFICE_TEST_URL);
  const auth = createAuth(db, config, mailer, office);
  const clouds: FitnessClouds = { polar: polarCloud(config.FITNESS_TEST_CLOUD_URL) };
  const providers = connectionProviders(config.CONNECTION_TEST_URL);
  const extensions = loadExtensions(config.EXTENSIONS_DIR);
  @Module({
    // Nur für Routen mit @UseGuards(ThrottlerGuard), z. B. die Passwortabfrage beim Konto löschen oder beim zweiten Faktor. Die Anmeldung begrenzt Better Auth selbst.
    // Gezählt wird pro Konto (req.user kommt aus dem AuthGuard davor), damit eine fremde Sitzung nicht beliebig Passwörter raten kann.
    // Zweiter Zähler "calendar" (M6): je Abo-Link, nicht je IP (Google ruft alle Abos von wenigen Adressen ab). Jeder Zähler gilt nur
    // für seine Routen, damit die Passwortgrenze nicht den Kalender trifft und umgekehrt.
    imports: [ThrottlerModule.forRoot({
      throttlers: [
        { name: "default", ttl: PASSWORD_CHECK_WINDOW_MS, limit: PASSWORD_CHECK_LIMIT, skipIf: (ctx) => ctx.getClass() === CalendarFeedController || ctx.getClass() === GameEventsController || ctx.getClass() === TestDaysController },
        // M15 Teil B: Live-Erfassung, je Konto LIVE_WRITE_LIMIT Schreibvorgänge pro Minute und Route (Warteschlange sendet danach später weiter).
        // M16 Teil B: Erfassen am Testtag und CSV-Upload nutzen dieselbe Grenze.
        { name: "live", ttl: 60_000, limit: LIVE_WRITE_LIMIT, skipIf: (ctx) => ctx.getClass() !== GameEventsController && ctx.getClass() !== TestDaysController },
        {
          name: "calendar", ttl: FEED_FETCH_WINDOW_MS, limit: FEED_FETCH_LIMIT, skipIf: (ctx) => ctx.getClass() !== CalendarFeedController,
          // Falsches Format teilt sich einen Zähler je IP, damit Zufallspfade den Speicher des Zählers nicht beliebig füllen.
          getTracker: (req: any) => {
            const f = String(req.params?.file ?? "");
            const token = f.endsWith(".ics") ? f.slice(0, -4) : "";
            return isTokenFormat(token) ? `cal:${hashToken(token)}` : `cal-ip:${req.ip}`;
          },
        },
      ],
      getTracker: (req: any) => (req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`),
      errorMessage: "Zu viele Versuche. Bitte später erneut probieren.",
    })],
    controllers: [HealthController, MeController, TwoFactorController, OfficeSignInController, OfficeSettingsController, OfficeCalendarController, MyOfficeController, RoleSwitchController, CalendarFeedController, CalendarSettingsController, ClubRemindersController, EventsController, SubgroupsController, ViewsController, AvailabilityController, HelpersController, CarpoolsController, TransfersController, PushController, AdminController, AdminCenterController, InvitationsController, ClubDataController, RolloverController, PrivacyController, ProfilesController, CareerController, VenuesController, ModulesController, GroupsController, OrganigrammController, PartnersController, AddressListsController, FinanceController, InvoicesController, MemberRequestsController, AddressEntriesController, MemberSettingsController, MemberAreaController, MemberApplicationsController, MemberReportsController, PublicApplicationsController, AnnouncementsController, SearchController, TrainingController, AttendanceController, GamesController, GamePrepController, GameEventsController, StatsController, MetricsController, TestsController, TestDaysController, TestResultsController, TestProgramsController, TestPackagesController, VitalsController, SurveysController, WellnessController, LoadController, FitnessController, FitnessCloudController, ConnectionsController, ProposalsController, PlayerHealthController, VideoController, VideoFilesController, RosterExportController, MeasuresController, AssessmentsController, ClubFileController, DataImportController, FirstRunController, ExtensionsController, ExtensionApiController],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: DB, useValue: db },
      { provide: AUTH, useValue: auth },
      { provide: MAILER, useValue: mailer },
      { provide: PUSH_SENDER, useValue: createPushSender(config) },
      { provide: VIDEO_STORAGE, useValue: videoStorageFrom(config) },
      { provide: FITNESS_CLOUDS, useValue: clouds },
      { provide: FITNESS_SYNC, useValue: new FitnessSync(db, clouds, config.APP_SECRET) },
      { provide: CONNECTION_PROVIDERS, useValue: providers },
      { provide: CONNECTION_SYNC, useValue: new ConnectionSync(db, providers, config.APP_SECRET) },
      { provide: OFFICE_PROVIDERS, useValue: office },
      { provide: OFFICE_CALENDAR, useValue: new OfficeCalendarSync(db, office, config) },
      { provide: EXTENSIONS, useValue: extensions },
      { provide: EXTENSION_EVENTS, useValue: new ExtensionEvents(db, extensions) },
      AuthGuard,
      ExtensionGuard,
      NotificationWorker,
    ],
  })
  class AppModule {}
  return { module: AppModule, auth, db };
}
