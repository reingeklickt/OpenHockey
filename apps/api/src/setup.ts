import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { toNodeHandler } from "better-auth/node";
import express from "express";
import type { Auth } from "./auth";

/** App muss mit `bodyParser: false` erzeugt werden: Better Auth liest den Body selbst. */
export function setupApp(app: NestExpressApplication, auth: Auth, docs = true) {
  app.getHttpAdapter().getInstance().all("/api/auth/*", toNodeHandler(auth));
  app.use(express.json());
  app.disable("x-powered-by");
  if (!docs) return app;
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("OpenHockey API").setVersion("0.0.0").build());
  SwaggerModule.setup("api/docs", app, doc);
  return app;
}
