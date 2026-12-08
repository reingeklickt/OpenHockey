import { Module } from "@nestjs/common";
import { createDb } from "@openhockey/db";
import { createAuth } from "./auth";
import { HealthController, MeController } from "./app.controller";
import { AuthGuard } from "./auth.guard";
import { loadConfig, type Config } from "./config";
import { createMailer } from "./mailer";
import { AUTH, CONFIG, DB } from "./tokens";

export function appModule(config: Config = loadConfig()) {
  const { db } = createDb(config.DATABASE_URL);
  const auth = createAuth(db, config, createMailer(config));
  @Module({
    controllers: [HealthController, MeController],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: DB, useValue: db },
      { provide: AUTH, useValue: auth },
      AuthGuard,
    ],
  })
  class AppModule {}
  return { module: AppModule, auth };
}
