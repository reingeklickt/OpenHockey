import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";

export function setupApp(app: INestApplication) {
  app.use(cookieParser());
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("OpenHockey API").setVersion("0.0.0").build());
  SwaggerModule.setup("api/docs", app, doc);
  return app;
}
