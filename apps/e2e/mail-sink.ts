// Fängt alle Mails der API ab (SMTP) und stellt sie per HTTP bereit. So läuft der echte Versandweg mit, ohne Docker.
import { createServer } from "node:http";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

const SMTP_PORT = Number(process.env.SMTP_PORT ?? 1025);
const HTTP_PORT = Number(process.env.MAIL_HTTP_PORT ?? 8026);
const mails: { to: string; subject: string; text: string }[] = [];

const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS", "AUTH"],
  onData(stream, _session, done) {
    simpleParser(stream).then((m) => {
      const to = [m.to].flat().flatMap((a) => a?.value ?? []).map((a) => a.address ?? "");
      for (const t of to) mails.push({ to: t.toLowerCase(), subject: m.subject ?? "", text: m.text ?? "" });
      done();
    }, done);
  },
});
smtp.listen(SMTP_PORT, "127.0.0.1");

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "DELETE") { mails.length = 0; res.end("ok"); return; }
  const to = url.searchParams.get("to")?.toLowerCase();
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(to ? mails.filter((m) => m.to === to) : mails));
}).listen(HTTP_PORT, "127.0.0.1", () => console.log(`Mail-Sink: SMTP ${SMTP_PORT}, HTTP ${HTTP_PORT}`));
