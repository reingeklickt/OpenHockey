"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Handshake, Plus } from "lucide-react";
import { PARTNER_KINDS } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { appLocale } from "../../lib/locale";
import { Actions, Button, EmptyState, GroupedList, Loading, LoadError, Notice, Row, Segmented, Shell, StatusPill, Surface, WhoSees } from "../../lib/ui";
import { dayText, partnerBody, PartnerFields, useKindLabel } from "./parts";
import m from "./partner.module.css";

interface Item { id: string; name: string; kind: string; startsOn: string | null; endsOn: string | null; visibility: "managers" | "club"; ended: boolean; upcoming: boolean; agreements: number; expired: number; expiring: number }
interface List { canManage: boolean; partners: Item[] }

/** M22: Partner des Vereins, nach Art geordnet. Der Server entscheidet, wer sie sieht (`partner:view`). */
export default function PartnerListe() {
  const t = useTranslations("partner");
  const me = useMe();
  const [status, setStatus] = useState<"active" | "ended">("active");
  const [data, setData] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const kind = useKindLabel("partnerArt");
  const on = !!me?.canViewPartners;

  /** Nur die Antwort auf die letzte Anfrage zählt (schneller Wechsel laufend/beendet). */
  const latest = useRef(0);
  const load = useCallback(() => {
    const n = ++latest.current;
    setData(null); setError("");
    api<List>(`/partners?status=${status}`).then((d) => { if (n === latest.current) setData(d); })
      .catch((e: Error) => { if (n === latest.current) setError(e.message); });
  }, [status]);
  useEffect(() => { if (on) load(); }, [on, load]);

  if (me && !on) return <Shell title={t("titel")}><Notice tone="info">{t(me.modules.includes("partners") ? "keinRecht" : "modulAus")}</Notice></Shell>;

  // Vorschläge in fester Reihenfolge, eigene Arten danach nach Alphabet.
  const known: readonly string[] = PARTNER_KINDS;
  const rank = (k: string) => (known.includes(k) ? known.indexOf(k) : known.length);
  const kinds = [...new Set(data?.partners.map((p) => p.kind) ?? [])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, appLocale()));
  return (
    <Shell title={t("titel")}>
      <p className={m.lead}>{t("einleitung")}</p>
      {data?.canManage && !creating && <Actions><Button variant="primary" onPress={() => setCreating(true)}><Plus size={18} aria-hidden />{t("neu")}</Button></Actions>}
      {creating && <NewPartner onCancel={() => setCreating(false)} />}
      <Segmented label={t("stand")} value={status} onChange={setStatus} options={[{ id: "active", label: t("laufend") }, { id: "ended", label: t("beendet") }]} />
      {!data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />) : data.partners.length === 0 ? (
        <EmptyState icon={Handshake}>{t(status === "active" ? "keineLaufenden" : "keineBeendeten")}</EmptyState>
      ) : kinds.map((k) => (
        <GroupedList key={k} title={kind(k)}>
          {data.partners.filter((p) => p.kind === k).map((p) => (
            <Row key={p.id} href={`/partner/${p.id}`}
              sub={p.ended ? t("beendetSeit", { date: dayText(p.endsOn!) }) : p.upcoming ? t("beginntAm", { date: dayText(p.startsOn!) }) : p.endsOn ? t("endetAm", { date: dayText(p.endsOn) }) : t("absprachenAnzahl", { n: p.agreements })}
              value={p.expired + p.expiring > 0 ? (
                <span className={m.pills}>
                  {p.expired > 0 && <StatusPill tone="error">{t("abgelaufenAnzahl", { n: p.expired })}</StatusPill>}
                  {p.expiring > 0 && <StatusPill tone="warning">{t("baldAnzahl", { n: p.expiring })}</StatusPill>}
                </span>
              ) : undefined}>
              {p.name}
            </Row>
          ))}
        </GroupedList>
      ))}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}

function NewPartner({ onCancel }: { onCancel: () => void }) {
  const t = useTranslations("partner");
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = partnerBody(new FormData(e.currentTarget));
    setBusy(true); setError("");
    try { router.push(`/partner/${(await api<{ id: string }>("/partners", { method: "POST", body })).id}`); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <Surface as="form" className={m.form} onSubmit={submit} aria-label={t("neu")}>
      {error && <Notice tone="error">{error}</Notice>}
      <PartnerFields />
      <Actions>
        <Button variant="primary" type="submit" isDisabled={busy}>{t("anlegen")}</Button>
        <Button onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}
