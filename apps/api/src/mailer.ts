import nodemailer from "nodemailer";
import type { Config } from "./config";

export interface Mail { to: string; subject: string; text: string }
export type SendMail = (m: Mail) => Promise<void>;

/** Ohne SMTP_URL (nur Entwicklung/Test): Mail ins Log und in `outbox`. */
export const outbox: Mail[] = [];

export function createMailer(cfg: Config): SendMail {
  if (!cfg.SMTP_URL) {
    return async (m) => {
      outbox.push(m);
      if (cfg.NODE_ENV !== "test") console.log(`[Mail an ${m.to}] ${m.subject}\n${m.text}`);
    };
  }
  const transport = nodemailer.createTransport(cfg.SMTP_URL);
  return async (m) => { await transport.sendMail({ from: cfg.MAIL_FROM, ...m }); };
}
