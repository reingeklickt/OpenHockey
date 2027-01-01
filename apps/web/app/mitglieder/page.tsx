"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookUser, Download, Plus, SquarePen } from "lucide-react";
import { ENTRY_STATUSES, type EntryStatus } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, SelectField, Shell, StatusPill, WhoSees } from "../../lib/ui";
import { dayText } from "../partner/parts";
import { open, useMemberSettings, type EntryList, type ListEntry, type NamedItem } from "./parts";
import { BulkPanel, ExportPanel, useSavedLists, type ListFilter } from "./tools";
import m from "./mitglieder.module.css";

interface Filter extends ListFilter { page: number }
const START: Filter = { q: "", status: "members", typeId: "", areaId: "", labelId: "", page: 1 };
/** Filter stehen in der Adresse: „Zurück“ vom Eintrag führt zur selben Liste. */
const toQuery = (f: Filter) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v && v !== START[k as keyof Filter]) q.set(k, String(v).trim());
  return q.toString();
};
function fromQuery(search: string): Filter {
  const q = new URLSearchParams(search);
  const status = q.get("status") as EntryStatus;
  return { q: q.get("q") ?? "", status: ENTRY_STATUSES.includes(status) ? status : "members", typeId: q.get("typeId") ?? "", areaId: q.get("areaId") ?? "", labelId: q.get("labelId") ?? "", page: Math.max(1, Number(q.get("page")) || 1) };
}

/** M27: Adressbuch des Vereins. Der Server entscheidet, wer es sieht (`member:view`), filtert und blättert. */
export default function Mitglieder() {
  const t = useTranslations("mitglieder");
  const me = useMe();
  const router = useRouter();
  const on = !!me?.canViewMembers;
  const { settings } = useMemberSettings(on);
  const saved = useSavedLists(on);
  const [listId, setListId] = useState("");
  const [tool, setTool] = useState<"export" | "bulk" | null>(null);
  const [f, setF] = useState<Filter | null>(null);
  const [data, setData] = useState<EntryList | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setF(fromQuery(window.location.search)); }, []);

  const latest = useRef(0);
  const load = useCallback((x: Filter) => {
    const n = ++latest.current;
    setError("");
    api<EntryList>(`/address-entries?${toQuery(x)}`).then((d) => { if (n === latest.current) setData(d); })
      .catch((e: Error) => { if (n === latest.current) { setData(null); setError(e.message); } });
  }, []);
  useEffect(() => {
    if (!on || !f) return;
    const timer = setTimeout(() => {
      const q = toQuery(f);
      window.history.replaceState(window.history.state, "", q ? `/mitglieder?${q}` : "/mitglieder");
      load(f);
    }, f.q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [on, f, load]);

  if (me && !on) return <Shell title={t("titel")}><Notice tone="info">{t(me.modules.includes("members") ? "keinRecht" : "modulAus")}</Notice></Shell>;
  const list = saved.lists.find((x) => x.id === listId) ?? null;
  const set = (x: Partial<Filter>) => setF((old) => ({ ...(old ?? START), page: 1, ...x }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = !!f && (!!f.q || !!f.typeId || !!f.areaId || !!f.labelId);
  const select = (name: "typeId" | "areaId" | "labelId", label: string, all: string, items: NamedItem[]) => items.length > 0 && (
    <SelectField label={label} value={f?.[name] ?? ""} onChange={(e) => set({ [name]: e.target.value })}>
      <option value="">{all}</option>
      {open(items, f?.[name]).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </SelectField>
  );
  return (
    <Shell title={t("titel")}>
      <p className={m.lead}>{t("einleitung")}</p>
      {data?.canManage && <Actions><Button variant="primary" onPress={() => router.push("/mitglieder/neu")}><Plus size={18} aria-hidden />{t("neu")}</Button></Actions>}
      {data?.canManage && me && ["member_area", "member_applications"].some((x) => me.modules.includes(x)) && <GroupedList><Row href="/mitglieder/antraege" sub={t("antraegeText")} value={me.memberTodo ? <StatusPill tone="warning">{t("antraegeOffen", { n: me.memberTodo })}</StatusPill> : undefined}>{t("antraege")}</Row></GroupedList>}
      {data && me?.modules.includes("member_reports") && <GroupedList><Row href="/mitglieder/zahlen" sub={t("zahlenText")}>{t("zahlen")}</Row></GroupedList>}
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        {saved.lists.length > 0 && (
          <SelectField label={t("listen.gespeichert")} value={listId} onChange={(e) => { const x = saved.lists.find((l) => l.id === e.target.value); setListId(e.target.value); setF({ ...START, ...x?.filter }); }}>
            <option value="">{t("listen.keine")}</option>
            {saved.lists.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </SelectField>
        )}
        <Field label={t("suchen")} hint={t("suchenHinweis")} type="search" maxLength={80} value={f?.q ?? ""} onChange={(e) => set({ q: e.target.value })} />
        <div className={m.filters}>
          <SelectField label={t("wer")} value={f?.status ?? "members"} onChange={(e) => set({ status: e.target.value as EntryStatus })}>
            {ENTRY_STATUSES.map((x) => <option key={x} value={x}>{t(`status.${x}`)}</option>)}
          </SelectField>
          {settings && select("typeId", t("mitgliedsart"), t("alleArten"), settings.types)}
          {settings && select("areaId", t("abteilung"), t("alleAbteilungen"), settings.areas)}
          {settings && select("labelId", t("kennzeichen"), t("alleKennzeichen"), settings.labels)}
        </div>
      </form>
      {!data ? (error ? <LoadError onRetry={() => f && load(f)}>{error}</LoadError> : <Loading />) : (
        <>
          <p className={m.count} aria-live="polite">{t("anzahl", { n: data.total })}</p>
          {(data.canExport || data.canManage) && !tool && (
            <Actions>
              <Button onPress={() => setTool("export")}><Download size={18} aria-hidden />{t(data.canExport ? "listen.oeffnen" : "listen.nurSpeichern")}</Button>
              {data.canManage && <Button onPress={() => setTool("bulk")}><SquarePen size={18} aria-hidden />{t("sammeln.oeffnen")}</Button>}
            </Actions>
          )}
          {tool === "export" && settings && f && <ExportPanel key={listId} filter={f} total={data.total} settings={settings} list={list} canExport={data.canExport} canManage={data.canManage} onClose={() => setTool(null)}
            onSaved={async (id) => { await saved.load(); setListId(id); }} />}
          {tool === "bulk" && settings && f && <BulkPanel filter={f} settings={settings} today={data.today} onClose={() => setTool(null)} onDone={() => load(f)} />}
          {data.entries.length === 0 ? <EmptyState icon={BookUser}>{t(filtered || f?.status !== "members" ? "nichtsGefunden" : "nochLeer")}</EmptyState>
            : <GroupedList>{data.entries.map((x) => <EntryRow key={x.id} x={x} />)}</GroupedList>}
          {pages > 1 && (
            <nav className={m.pager} aria-label={t("blaettern")}>
              <Button isDisabled={data.page <= 1} onPress={() => set({ page: data.page - 1 })}>{t("zurueck")}</Button>
              <span>{t("seite", { page: data.page, pages })}</span>
              <Button isDisabled={data.page >= pages} onPress={() => set({ page: data.page + 1 })}>{t("weiter")}</Button>
            </nav>
          )}
        </>
      )}
      {data?.canManage && (
        <GroupedList title={t("werkzeuge.titel")}>
          {data.canAdopt && <Row href="/mitglieder/uebernehmen" sub={t("werkzeuge.uebernehmenText")}>{t("uebernehmen.titel")}</Row>}
          <Row href="/mitglieder/doppelte" sub={t("werkzeuge.doppelteText")}>{t("doppelte.titel")}</Row>
          {me?.isAdmin && <Row href="/import?bereich=members" sub={t("werkzeuge.importText")}>{t("werkzeuge.import")}</Row>}
        </GroupedList>
      )}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}

function EntryRow({ x }: { x: ListEntry }) {
  const t = useTranslations("mitglieder");
  const ms = x.membership;
  const member = ms && (ms.state === "future" ? t("abArt", { type: ms.type, date: dayText(ms.from) }) : ms.state === "ended" ? t("bisArt", { type: ms.type, date: dayText(ms.to!) }) : ms.type);
  const sub = [member, x.memberNumber && t("nummer", { n: x.memberNumber }), x.kind === "organization" && t("organisation"), x.city].filter(Boolean).join(", ");
  const endsSoon = ms?.state === "running" && ms.to;
  return (
    <Row href={`/mitglieder/${x.id}`} sub={sub || undefined} value={x.labels.length > 0 || x.birthDateMissing || endsSoon || x.deletesOn ? (
      <span className={m.pills}>
        {x.labels.map((l) => <StatusPill key={l} tone="neutral">{l}</StatusPill>)}
        {x.birthDateMissing && <StatusPill tone="warning">{t("geburtsdatumFehlt")}</StatusPill>}
        {endsSoon && <StatusPill tone="info">{t("bis", { date: dayText(ms.to!) })}</StatusPill>}
        {x.deletesOn && <StatusPill tone="warning">{t("wirdGeloescht", { date: dayText(x.deletesOn) })}</StatusPill>}
      </span>
    ) : undefined}>{x.name}</Row>
  );
}
