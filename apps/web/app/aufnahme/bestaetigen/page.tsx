"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../../../lib/api";
import { appLocale } from "../../../lib/locale";
import { LanguageSwitch } from "../../../lib/LanguageSettings";
import { Actions, Button, Loading, LoadError, Notice, Plain, useConfirm } from "../../../lib/ui";
import p from "../../../lib/shell/plain.module.css";
import { dayText } from "../../partner/parts";
import { ClubTexts } from "../texts";
import s from "../aufnahme.module.css";

interface Ask {
  state: "ask"; club: string; name: string; guardian: boolean; first: boolean; others: number; until: string; startsOn: string;
  persons: { name: string; type: string | null }[]; soleCustody: boolean; statutes: string; privacy: string;
}

/** Hinter dem Link aus der E-Mail. Öffnen ändert nichts (Virenscanner öffnen Links), zustimmen erst mit dem Knopf. */
export default function Bestaetigen() {
  const t = useTranslations("aufnahmeBestaetigen");
  const confirm = useConfirm();
  const [token, setToken] = useState("");
  const [x, setX] = useState<Ask | null>(null);
  const [end, setEnd] = useState<{ ok: boolean; text: string } | null>(null);
  const [failed, setFailed] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    const tok = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(tok); setFailed("");
    return api<Ask | { state: "done"; club: string }>("/public/membership-confirmations/preview", { method: "POST", body: { token: tok } })
      .then((r) => { if (r.state === "done") setEnd({ ok: true, text: t("schon", { club: r.club }) }); else setX(r); })
      .catch((e: Error) => { if (e instanceof ApiError && [400, 404].includes(e.status)) setEnd({ ok: false, text: t("ungueltig") }); else setFailed(e.message); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  async function answer(agree: boolean) {
    if (!x || (!agree && !(await confirm({ title: t("neinFrage"), message: t("neinText"), confirm: t("neinKnopf"), danger: true })))) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ waiting: number; deleted?: boolean }>("/public/membership-confirmations", { method: "POST", body: { token, agree } });
      setEnd({ ok: true, text: r.deleted ? t("geloescht") : r.waiting ? t(x.first ? "warteErste" : "warte", { n: r.waiting }) : t("vollstaendig", { club: x.club }) });
    } catch (e) { if (e instanceof ApiError && e.status === 404) setEnd({ ok: false, text: t("ungueltig") }); else setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Plain title={t("titel")}>
      {end ? <Notice tone={end.ok ? "success" : "error"}>{end.text}</Notice> : !x ? (failed ? <LoadError onRetry={load}>{failed}</LoadError> : <Loading lines={3} />) : (
        <>
          <p>{t("hallo", { name: x.name })}</p>
          <p>{t(x.guardian ? "fragtSorge" : "fragt", { club: x.club, date: dayText(x.startsOn) })}</p>
          <ul className={s.persons}>{x.persons.map((y) => <li key={y.name}>{y.type ? t("personArt", { name: y.name, type: y.type }) : y.name}</li>)}</ul>
          {x.soleCustody && <Notice tone="info">{t("allein")}</Notice>}
          <ClubTexts statutes={x.statutes} privacy={x.privacy} />
          <p className={s.hint}>{t("bis", { date: new Date(x.until).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" }) })}{x.others > 0 && ` ${t("weitere", { n: x.others })}`}</p>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions>
            <Button variant="primary" isDisabled={busy} onPress={() => answer(true)}>{t("ja")}</Button>
            <Button isDisabled={busy} onPress={() => answer(false)}>{t("nein")}</Button>
          </Actions>
        </>
      )}
      {!end && <div className={p.language}><LanguageSwitch /></div>}
    </Plain>
  );
}
