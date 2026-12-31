"use client";
import { ImagePlus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { CLUB_LOGO_UPLOAD_MAX } from "@openhockey/shared";
import { api, upload, useMe } from "./api";
import { changeClubLook, ClubLogo, useClubLook } from "./club-brand";
import { Button, Notice, Section, Surface, useConfirm, useToast } from "./ui";
import s from "./ClubColor.module.css";

type Saved = { logoVersion: number | null };

/** Vereinslogo in den Einstellungen: hochladen, ersetzen, entfernen. Verkleinern und Prüfen macht die API. */
export function ClubLogoSetting() {
  const t = useTranslations("vereinslogo");
  const club = useClubLook(useMe());
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const confirm = useConfirm();
  if (!club) return null;

  async function run(action: () => Promise<Saved>, done: string) {
    setBusy(true); setError("");
    try { changeClubLook(await action()); toast.show(done); }
    catch (e) { setError(e instanceof Error ? e.message : t("fehler")); }
    setBusy(false);
  }
  const pick = (f: File | undefined) => {
    if (file.current) file.current.value = ""; // dieselbe Datei darf noch einmal gewählt werden
    if (!f) return;
    if (f.size > CLUB_LOGO_UPLOAD_MAX) { setError(t("zuGross")); return; }
    void run(() => upload<Saved>("/club/logo", f), t("gespeichert"));
  };
  const remove = async () => {
    if (!(await confirm({ title: t("entfernenFrage"), message: t("entfernenText"), danger: true, confirm: t("entfernen") }))) return;
    void run(() => api<Saved>("/club/logo", { method: "DELETE" }), t("entfernt"));
  };

  return (
    <Section title={t("titel")}>
      <Surface>
        <p className={s.text}>{t("beschreibung")}</p>
        <ClubLogo club={club} alt={t("alt", { verein: club.name })} large />
        <div className={s.actions}>
          <Button onPress={() => file.current?.click()} isDisabled={busy}><ImagePlus size={18} aria-hidden />{club.logoVersion ? t("ersetzen") : t("hochladen")}</Button>
          {club.logoVersion && <Button variant="danger" onPress={remove} isDisabled={busy}><Trash2 size={18} aria-hidden />{t("entfernen")}</Button>}
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={t("dateiWaehlen")} onChange={(e) => pick(e.target.files?.[0])} />
        <p className={s.hint}>{t("formate")}</p>
        {error && <div className={s.actions}><Notice tone="error">{error}</Notice></div>}
      </Surface>
    </Section>
  );
}
