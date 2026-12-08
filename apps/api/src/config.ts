import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_SECRET: z.string().min(16, "APP_SECRET fehlt oder ist kürzer als 16 Zeichen"),
  PORT: z.coerce.number().default(3001),
  NODE_ENV: z.string().default("development"),
});
export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Ungültige Konfiguration: ${msg}`);
  }
  return r.data;
}
