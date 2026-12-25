"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Loading, Notice, Plain, Segmented } from "../../lib/ui";
import { api, setClub, type Me } from "../../lib/api";
import { homePath } from "../../lib/shell/nav";
import { LanguageSwitch } from "../../lib/LanguageSettings";
import { TestClubForm, type TestClubResult } from "../../lib/TestClubImport";
import s from "../../lib/shell/plain.module.css";

type Kind = "test" | "own";

/** Ersteinrichtung einer leeren Installation (docs/Betrieb.md): Code aus dem Protokoll, dann Testverein einlesen oder eigenen Verein anlegen. */
export default function FirstRun() {
  const t = useTranslations("einrichtung");
  const [needed, setNeeded] = useState(false);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<Kind>("test");
  const [done, setDone] = useState<{ club: TestClubResult; password: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ needed: boolean }>("/first-run").then((r) => { if (r.needed) setNeeded(true); else window.location.replace("/"); }, (e) => setError(e.message));
  }, []);

  async function run(job: () => Promise<void>) {
    setBusy(true); setError("");
    try { await job(); } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  /** `next`: Ziel nach der Anmeldung, sonst die Startseite der Person. */
  async function signIn(email: string, password: string, next?: string) {
    setClub(null);
    await api("/auth/sign-in/email", { method: "POST", body: { email, password } });
    window.location.href = next ?? homePath(await api<Me>("/me"));
  }
  const values = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };
  const problem = error && <Notice tone="error">{error}</Notice>;

  if (!needed) return <Plain title={t("titel")}>{problem || <Loading />}</Plain>;
  if (done) {
    return (
      <Plain title={t("fertig", { name: done.club.name })} intro={t("fertigHinweis")}>
        <div className={s.choices}>
          {done.club.admins.map((a) => (
            <Button key={a.email} variant="secondary" isDisabled={busy} onPress={() => void run(() => signIn(a.email, done.password))}>{t("anmeldenAls", { name: a.name, email: a.email })}</Button>
          ))}
        </div>
        {problem}
      </Plain>
    );
  }
  if (!code) {
    return (
      <Plain title={t("titel")} intro={t("intro")}>
        <form onSubmit={(e) => { const v = values(e); void run(async () => { await api("/first-run/code", { method: "POST", body: { code: v.code } }); setCode(v.code!); }); }}>
          <Field label={t("code")} name="code" autoComplete="off" required hint={t("codeHinweis")} />
          {problem}
          <Button variant="primary" type="submit" isDisabled={busy}>{t("weiter")}</Button>
        </form>
        <div className={s.language}><LanguageSwitch /></div>
      </Plain>
    );
  }
  return (
    <Plain title={t("titel")} intro={t("wahlHinweis")}>
      <div className={s.choice}><Segmented label={t("wahl")} value={kind} onChange={(k) => { setKind(k); setError(""); }} options={[{ id: "test", label: t("test") }, { id: "own", label: t("eigener") }]} /></div>
      {/* Beide Wege bleiben im Dokument: Wer kurz umschaltet, verliert weder Eingaben noch die geprüfte Datei. */}
      <div hidden={kind !== "test"}>
        <p>{t("testHinweis")}</p>
        <TestClubForm path="/first-run/test-club" extra={{ code }} onDone={(club, password) => setDone({ club, password })} />
      </div>
      <div hidden={kind !== "own"}>
        <form onSubmit={(e) => {
          const v = values(e);
          void run(async () => { await api("/first-run/club", { method: "POST", body: { ...v, code } }); await signIn(v.email!, v.password!, "/stammdaten"); });
        }}>
          <p>{t("eigenerHinweis")}</p>
          <Field label={t("vereinsname")} name="clubName" maxLength={120} required />
          <Field label={t("name")} name="name" autoComplete="name" required />
          <Field label={t("email")} name="email" type="email" autoComplete="username" required />
          <Field label={t("passwort")} name="password" type="password" minLength={10} maxLength={128} autoComplete="new-password" required hint={t("passwortHinweis")} />
          {problem}
          <Button variant="primary" type="submit" isDisabled={busy}>{t("anlegen")}</Button>
        </form>
      </div>
    </Plain>
  );
}
