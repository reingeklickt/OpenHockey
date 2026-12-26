"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Film } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { appLocale, serverText } from "../../lib/locale";
import { getParam, setParams } from "../../lib/views";
import { EmptyState, GroupedList, Loading, Notice, Row, Section, SelectField, Shell, StatusPill, Surface, WhoSees } from "../../lib/ui";
import { TeamOptions } from "../../lib/TeamOptions";
import { VideoUpload } from "../../lib/video/VideoUpload";
import { clock } from "../../lib/video/VideoPlayer";
import { bytesToGb, type VideoStatus } from "@openhockey/shared";
import s from "../../lib/video/video.module.css";

interface TeamVideos {
  canManage: boolean; canAnnotate: boolean; quotaBytes: number; usedBytes: number;
  games: { id: string; opponent: string; startsAt: string | null }[];
  videos: { id: string; title: string; status: VideoStatus; bytes: number; durationMs: number | null; createdAt: string; deleteAfter: string; expired: boolean; game: { id: string; opponent: string } | null; error: string | null; locked: boolean; reviews?: { dueAt: string }[] }[];
}
interface Mine {
  videos: { id: string; title: string }[];
  clips: { id: string; title: string; videoId: string; videoTitle: string; startMs: number; endMs: number }[];
  playlists: { id: string; title: string }[];
}
interface Playlists { canAnnotate: boolean; playlists: { id: string; title: string; clips: number }[] }

const TONE: Record<VideoStatus, "neutral" | "warning" | "success" | "error"> = { uploading: "neutral", queued: "warning", processing: "warning", ready: "success", failed: "error" };

/**
 * v0.9.0 Teil K–M: Videos. Trainerstab: Videos des Teams mit Hochladen, Speicher und Playlists. Alle: was mit mir, meinem Team
 * oder meiner Gruppe geteilt ist. Rechte prüft der Server.
 */
export default function VideoPage() {
  const t = useTranslations("video");
  const me = useMe();
  const teams = (me?.teams ?? []).filter((x) => x.canViewVideo && !x.archived);
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState<TeamVideos | null>(null);
  const [lists, setLists] = useState<Playlists | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  /** Laufende Uploads: So lange bleibt das Team stehen, ein Wechsel nähme Fortschritt, „Anhalten“ und Fehlermeldung weg. */
  const [uploads, setUploads] = useState(0);
  const trackUpload = useCallback((by: 1 | -1) => setUploads((n) => n + by), []);
  useEffect(() => { if (!teamId && teams[0]) setTeamId((teams.find((x) => x.id === getParam("team")) ?? teams[0]).id); }, [teams, teamId]);
  useEffect(() => { if (me) api<Mine>("/me/videos").then(setMine).catch(() => setMine({ videos: [], clips: [], playlists: [] })); }, [me]);
  useEffect(() => {
    if (!teamId) return;
    setParams({ team: teamId });
    let stale = false;
    setError("");
    api<TeamVideos>(`/teams/${teamId}/videos`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    api<Playlists>(`/teams/${teamId}/video-playlists`).then((d) => { if (!stale) setLists(d); }).catch(() => { if (!stale) setLists(null); });
    return () => { stale = true; };
  }, [teamId, version]);
  // Solange etwas umgewandelt wird, alle 15 Sekunden nachsehen.
  const busy = !!data?.videos.some((v) => v.status === "queued" || v.status === "processing");
  useEffect(() => { if (!busy) return; const i = setInterval(() => setVersion((v) => v + 1), 15_000); return () => clearInterval(i); }, [busy]);

  const date = (iso: string) => new Date(iso).toLocaleDateString(appLocale(), { day: "numeric", month: "short", year: "numeric" });
  const shared = mine && (mine.videos.length + mine.clips.length + mine.playlists.length > 0);
  const waiting = data?.videos.find((v) => v.status === "uploading") ?? null;

  return (
    <Shell title={t("titel")} area="leistung">
      {teams.length > 1 && <SelectField label={t("team")} value={teamId} disabled={uploads > 0} hint={uploads > 0 ? t("teamGesperrt") : undefined} onChange={(e) => { if (e.target.value === teamId) return; setData(null); setLists(null); setTeamId(e.target.value); }}><TeamOptions teams={teams} /></SelectField>}
      {error && <Notice tone="error">{error}</Notice>}
      {teamId && !data && !error && <Loading lines={4} />}
      {data && (
        <>
          {data.canManage && (
            <Section title={t("hochladenTitel")} action={<a href="/video/einstellungen" className={s.actionLink}>{t("einstellungenLink")}</a>}>
              <Surface>
                <p className={s.quota}>{t("speicher", { used: bytesToGb(data.usedBytes), quota: bytesToGb(data.quotaBytes) })}</p>
                <VideoUpload teamId={teamId} games={data.games} tz={me?.club?.timezone} onDone={() => setVersion((v) => v + 1)} onActive={trackUpload} />
                {waiting && <VideoUpload key={waiting.id} teamId={teamId} games={[]} resumeFor={waiting} onDone={() => setVersion((v) => v + 1)} onActive={trackUpload} />}
              </Surface>
            </Section>
          )}
          {data.videos.length === 0 ? <EmptyState icon={Film}>{t("keineVideos")}</EmptyState> : (
            <GroupedList title={t("videosDesTeams")} footer={<WhoSees>{t("werSiehtTeam")}</WhoSees>}>
              {data.videos.map((v) => (
                <Row key={v.id} href={!v.expired && (v.reviews?.length || (v.status === "ready" && !v.locked)) ? `/video/${v.id}` : undefined}
                  sub={[v.game ? t("gegen", { opponent: v.game.opponent }) : null, date(v.createdAt), v.durationMs ? t("dauer", { zeit: clock(v.durationMs) }) : null, v.expired ? t("fristAbgelaufen") : t("loeschtAm", { date: date(v.deleteAfter) }), v.error && serverText(v.error)].filter(Boolean).join(", ")}
                  value={v.locked ? <StatusPill tone="error">{t("gesperrt")}</StatusPill>
                    : v.reviews?.[0] ? <StatusPill tone="warning">{t("pruefen", { date: date(v.reviews[0].dueAt) })}</StatusPill>
                    : <StatusPill tone={TONE[v.status]}>{t(`status.${v.status}`)}</StatusPill>}>
                  {v.title}
                </Row>
              ))}
            </GroupedList>
          )}
          {lists && lists.playlists.length > 0 && (
            <GroupedList title={t("playlists")}>
              {lists.playlists.map((p) => <Row key={p.id} href={`/video/playlist/${p.id}`} sub={t("anzahlClips", { count: p.clips })}>{p.title}</Row>)}
            </GroupedList>
          )}
        </>
      )}
      {mine && (shared ? (
        <GroupedList title={t("mitMirGeteilt")} footer={<WhoSees>{t("werSiehtGeteilt")}</WhoSees>}>
          {mine.videos.map((v) => <Row key={v.id} href={`/video/${v.id}`} sub={t("ganzesVideo")}>{v.title}</Row>)}
          {mine.clips.map((c) => <Row key={c.id} href={`/video/${c.videoId}?clip=${c.id}`} sub={`${c.videoTitle}, ${clock(c.endMs - c.startMs)}`}>{c.title}</Row>)}
          {mine.playlists.map((p) => <Row key={p.id} href={`/video/playlist/${p.id}`} sub={t("playlist")}>{p.title}</Row>)}
        </GroupedList>
      ) : teams.length === 0 && <EmptyState icon={Film}>{t("nichtsGeteilt")}</EmptyState>)}
    </Shell>
  );
}
