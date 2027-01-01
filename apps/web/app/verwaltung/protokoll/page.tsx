"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Download, ScrollText } from "lucide-react";
import { ADMIN_AUDIT_CATEGORIES, type AdminAuditCategory, type AdminAuditEntry } from "@openhockey/shared";
import { api, download, type Me } from "../../../lib/api";
import { Actions, Button, EmptyState, Loading, LoadError, Notice, SelectField, WhoSees } from "../../../lib/ui";
import { AdminPage } from "../AdminPage";
import { AuditList } from "../AuditList";
import z from "../zentrale.module.css";

interface Page { entries: AdminAuditEntry[]; nextCursor: string | null }

/** Wer wann was in der Verwaltung geändert hat. */
export default function Protokoll() {
  const t = useTranslations("nav.eintrag");
  return <AdminPage title={t("protokoll")}>{(me) => <Log me={me} />}</AdminPage>;
}

function Log({ me }: { me: Me }) {
  const t = useTranslations("protokoll");
  const [category, setCategory] = useState<"" | AdminAuditCategory>("");
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [busy, setBusy] = useState(false);
  // Jede Abfrage bekommt eine Nummer: Eine späte Antwort des alten Filters wird verworfen.
  const gen = useRef(0);
  const query = (cursor?: string) => new URLSearchParams({ ...(category && { category }), ...(cursor && { cursor }) }).toString();
  const load = async (cursor?: string) => {
    const mine = ++gen.current;
    setError("");
    try {
      const r = await api<Page>(`/admin/audit?${query(cursor)}`);
      if (mine === gen.current) setPage((p) => (cursor && p ? { entries: [...p.entries, ...r.entries], nextCursor: r.nextCursor } : r));
    } catch (e) { if (mine === gen.current) setError((e as Error).message); }
  };
  useEffect(() => { setPage(null); void load(); }, [category]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true); setExportError("");
    try { await download(`/admin/audit/export?${query()}`, t("dateiname")); } catch (e) { setExportError((e as Error).message); }
    setBusy(false);
  };
  return (
    <>
      <div className={z.toolbar}>
        <SelectField label={t("bereich")} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          <option value="">{t("alle")}</option>
          {ADMIN_AUDIT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`kategorie.${c}`)}</option>)}
        </SelectField>
        <Button onPress={save} isDisabled={busy}><Download size={18} aria-hidden />{t("alsDatei")}</Button>
      </div>
      {exportError && <Notice tone="error">{exportError}</Notice>}
      {page && (page.entries.length === 0 ? <EmptyState icon={ScrollText}>{t("leer")}</EmptyState> : <AuditList entries={page.entries} tz={me.club!.timezone} />)}
      {error ? <LoadError onRetry={() => load(page?.nextCursor ?? undefined)}>{error}</LoadError> : !page && <Loading lines={8} />}
      {page?.nextCursor && !error && <Actions><Button onPress={() => load(page.nextCursor!)}>{t("mehrLaden")}</Button></Actions>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
