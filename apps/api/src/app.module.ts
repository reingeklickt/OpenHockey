import { Module } from "@nestjs/common";
import { createDb } from "@openhockey/db";
import { createAuth } from "./auth";
import { HealthController, MeController } from "./app.controller";
import { AuthGuard } from "./auth.guard";
import { loadConfig, type Config } from "./config";
import { AdminController, InvitationsController } from "./admin.controller";
import { EventsController } from "./events.controller";
import { AvailabilityController } from "./availability.controller";
import { HelpersController } from "./helpers.controller";
import { CarpoolsController } from "./carpools.controller";
import { TransfersController } from "./transfers.controller";
import { PushController } from "./push.controller";
import { ClubDataController } from "./clubdata.controller";
import { RolloverController } from "./rollover.controller";
import { PrivacyController } from "./privacy.controller";
import { createPushSender } from "./push";
import { NotificationWorker } from "./notifications";
import { createMailer } from "./mailer";
import { AUTH, CONFIG, DB, MAILER, PUSH_SENDER } from "./tokens";

export function appModule(config: Config = loadConfig()) {
  const { db } = createDb(config.DATABASE_URL);
  const mailer = createMailer(config);
  const auth = createAuth(db, config, mailer);
  @Module({
    controllers: [HealthController, MeController, EventsController, AvailabilityController, HelpersController, CarpoolsController, TransfersController, PushController, AdminController, InvitationsController, ClubDataController, RolloverController, PrivacyController],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: DB, useValue: db },
      { provide: AUTH, useValue: auth },
      { provide: MAILER, useValue: mailer },
      { provide: PUSH_SENDER, useValue: createPushSender(config) },
      AuthGuard,
      NotificationWorker,
    ],
  })
  class AppModule {}
  return { module: AppModule, auth, db };
}
