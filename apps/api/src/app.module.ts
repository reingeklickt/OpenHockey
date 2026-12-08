import { Module } from "@nestjs/common";
import { createDb } from "@openhockey/db";
import { AuthController, HealthController, MeController } from "./app.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { loadConfig, type Config } from "./config";
import { CONFIG, DB } from "./tokens";

export function appModule(config: Config = loadConfig()) {
  @Module({
    controllers: [HealthController, AuthController, MeController],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: DB, useValue: createDb(config.DATABASE_URL).db },
      AuthService,
      AuthGuard,
    ],
  })
  class AppModule {}
  return AppModule;
}
