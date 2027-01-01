"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, Field, LoadError, Loading, Notice, Segmented, SelectField, Shell, Toggle, WhoSees } from "../../../lib/ui";
import { SaveForm } from "../../../lib/SaveForm";
import { textOf } from "../../partner/parts";
import { ADDRESS_KEYS, AddressFields, addressBody, Choices, GenderField, open, Picker, ReachFields, reachBody, searchPlayers, useMemberSettings, type Found } from "../parts";
import type { Detail } from "../detail";
import v from "../../verwaltung.module.css";

/**
 * M27: Person oder Organisation ins Adressbuch aufnehmen. `?kind=<id>` legt eine sorgeberechtigte Person für dieses Kind an,
 * `?familie=<id>` ein weiteres Familienmitglied.
 */
export default function NeuerEintrag() {
  const t = useTranslations("mitglieder");
  const router = useRouter();
  const me = useMe();
  const on = !!me?.canViewMembers;
  const { settings, error, load } = useMemberSettings(on);
  const [link, setLink] = useState<{ as: "kind" | "familie"; id: string } | null>(null);
  const [other, setOther] = useState<Detail | null>(null);
  const [otherError, setOtherError] = useState("");
  const [kind, setKind] = useState<"person" | "organization">("person");
  const [fromSquad, setFromSquad] = useState(false);
  const [player, setPlayer] = useState<Found | null>(null);
  const [typeId, setTypeId] = useState("");
  const [family, setFamily] = useState(false);
  /** Anschrift nur auf Wunsch übernehmen: Getrennte Eltern haben oft verschiedene. */
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const as = q.get("kind") ? "kind" as const : q.get("familie") ? "familie" as const : null;
    if (as) { setLink({ as, id: q.get(as)! }); setFamily(as === "familie"); }
  }, []);
  useEffect(() => {
    if (on && link) api<Detail>(`/address-entries/${encodeURIComponent(link.id)}`).then(setOther).catch((e: Error) => setOtherError(e.message));
  }, [on, link]);

  const back = { href: link ? `/mitglieder/${link.id}` : "/mitglieder", label: other?.name ?? t("titel") };
  if (me && !on) return <Shell title={t("neu")}><Notice tone="info">{t(me.modules.includes("members") ? "keinRecht" : "modulAus")}</Notice></Shell>;
  if (otherError) return <Shell title={t("neu")} back={back}><Notice tone="error">{otherError}</Notice></Shell>;
  if (!settings || (link && !other)) return <Shell title={t("neu")} back={back}>{error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />}</Shell>;

  const person = kind === "person";
  const squad = person && !link && fromSquad;
  const hasAddress = !!other && ADDRESS_KEYS.some((k) => k !== "country" && other[k]);
  async function save(f: FormData): Promise<string | null> {
    if (squad && !player) return t("spielerFehlt");
    const labels = f.getAll("labels").map((labelId) => ({ labelId: String(labelId) }));
    const contact = { ...addressBody(f), ...reachBody(f), ...(labels.length ? { labels } : {}) };
    const areaIds = f.getAll("areaIds").map(String);
    const body = person ? {
      kind, ...contact, gender: textOf(f, "gender"),
      ...(squad ? { playerId: player!.id } : { firstName: String(f.get("firstName")), lastName: String(f.get("lastName")), birthDate: textOf(f, "birthDate") }),
      ...(typeId ? { membership: { typeId, validFrom: String(f.get("validFrom")) }, ...(areaIds.length ? { areaIds } : {}) } : {}),
      ...(link?.as === "kind" ? { guardianOf: link.id } : {}), ...(link && family ? { familyWith: link.id } : {}),
    } : { kind, ...contact, orgName: String(f.get("orgName")) };
    try { const r = await api<{ id: string }>("/address-entries", { method: "POST", body }); router.push(`/mitglieder/${link?.id ?? r.id}`); return await new Promise(() => {}); }
    catch (e) { return (e as Error).message; }
  }
  const title = link?.as === "kind" ? t("sorgeberechtigteFuer", { name: other!.name }) : link ? t("familieErweitern", { name: other!.name }) : t("neu");
  return (
    <Shell title={title} back={back}>
      {!link && <Segmented label={t("artDesEintrags")} value={kind} onChange={setKind} options={[{ id: "person", label: t("person") }, { id: "organization", label: t("organisation") }]} />}
      <p className={v.lead}>{t(link?.as === "kind" ? "zweckKind" : "zweck")}</p>
      <SaveForm label={title} submit={t("anlegen")} save={save} onCancel={() => router.push(back.href)}>
        {!person && <Field label={t("feld.name")} name="orgName" required maxLength={120} autoComplete="off" />}
        {person && !link && me?.canManagePlayers && <Toggle label={t("ausKader")} hint={t("ausKaderHinweis")} checked={fromSquad} onChange={setFromSquad} />}
        {squad && <Picker label={t("spielerSuchen")} search={searchPlayers} picked={player} onPick={setPlayer} />}
        {person && !squad && (
          <>
            <div className={v.two}>
              <Field label={t("feld.vorname")} name="firstName" required maxLength={60} autoComplete="off" />
              <Field label={t("feld.nachname")} name="lastName" required maxLength={60} autoComplete="off" />
            </div>
            <Field label={t("feld.geburtsdatum")} name="birthDate" type="date" min="1900-01-01" />
          </>
        )}
        {person && <GenderField />}
        {hasAddress && !copied && <Actions><Button onPress={() => setCopied(true)}>{t("anschriftVon", { name: other!.name })}</Button></Actions>}
        <AddressFields key={String(copied)} x={copied ? other! : undefined} />
        <ReachFields />
        {link && <Toggle label={t("inFamilie", { name: other!.name })} checked={family} onChange={setFamily} disabled={link.as === "familie"} />}
        {person && (
          <div className={v.two}>
            <SelectField label={t("mitgliedschaft")} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">{t("keineMitgliedschaft")}</option>
              {open(settings.types).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </SelectField>
            {typeId && <Field label={t("feld.eintritt")} name="validFrom" type="date" required />}
          </div>
        )}
        {person && typeId && <Choices legend={t("abteilungen")} name="areaIds" items={open(settings.areas)} />}
        <Choices legend={t("kennzeichen")} name="labels" items={open(settings.labels)} />
      </SaveForm>
      <p className={v.lead}>{t("keinZugang")}</p>
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
