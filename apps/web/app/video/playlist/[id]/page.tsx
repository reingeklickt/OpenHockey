"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../../lib/api";
import { Button, GroupedList, Loading, Notice, Row, Section, Shell, StatusPill, Surface, useConfirm, useToast } from "../../../../lib/ui";
import { clock, VideoPlayer } from "../../../../lib/video/VideoPlayer";
import { keepChoice, nextClip, type Choice } from "../../../../lib/video/playlist";
import { SharePanel, type Audience, type Share } from "../../../../lib/video/VideoTools";
import s from "../../../../lib/video/video.module.css";

interface Playlist {
  id: string; teamId: string; title: string; canAnnotate: boolean;
  items: { id: string; title: string; startMs: number; endMs: number; videoId: string; videoTitle: string; status: string }[];
  shares?: Share[];
}

/** v0.9.0 Teil M: Playlist spielt ihre Clips nacheinander ab; der Trainerstab ordnet, entfernt und teilt. */
export default function PlaylistPage() {
  const t = useTranslations("video");
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Playlist | null>(null);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<Choice>({ id: null, auto: false });
  const [playing, setPlaying] = useState(false);
  const items = useRef<Playlist["items"]>([]);
  const [audience, setAudience] = useState<Audience | null>(null);
  const load = useCallback(() => api<Playlist>(`/video-playlists/${id}`).then((d) => {
    const before = items.current;
    items.current = d.items;
    setData(d);
    setChoice((c) => keepChoice(before, d.items, c));
  }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  // Ziele zum Teilen (Spieler mit Einwilligung, Gruppen) kommen aus dem ersten Video der Playlist.
  useEffect(() => {
    const v = data?.items[0]?.videoId;
    if (!data?.canAnnotate || !v) return;
    api<{ teamId: string; players?: Audience["players"]; groups?: Audience["groups"] }>(`/videos/${v}`).then((d) => setAudience({ teamId: d.teamId, players: d.players ?? [], groups: d.groups ?? [] })).catch(() => {});
  }, [data]);

  if (error) return <Shell title={t("playlist")}><Notice tone="error">{error}</Notice></Shell>;
  if (!data) return <Shell title={t("playlist")}><Loading lines={4} /></Shell>;
  const item = data.items.find((i) => i.id === choice.id && i.status === "ready");
  function select(next: string | null) {
    if (!next || next === choice.id) return;
    setPlaying(false);
    setChoice({ id: next, auto: true });
  }

  async function save(ids: string[]) {
    try { await api(`/video-playlists/${id}`, { method: "PUT", body: { title: data!.title, clipIds: ids } }); load(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  function move(i: number, d: -1 | 1) {
    const ids = data!.items.map((x) => x.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void save(ids);
  }
  async function remove() {
    if (!(await confirm({ title: t("playlistLoeschenTitel"), message: t("playlistLoeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/video-playlists/${id}`, { method: "DELETE" }); window.location.href = "/video"; } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }

  return (
    <Shell title={data.title} back={{ href: "/video", label: t("titel") }}>
      {item ? <VideoPlayer key={item.id} videoId={item.videoId} clipId={item.id} autoPlay={choice.auto} onPlayingChange={setPlaying} onEnded={() => select(nextClip(data.items, item.id))} /> : <Notice>{t("playlistLeer")}</Notice>}
      <GroupedList title={t("clips")}>
        {data.items.map((c, i) => (
          <Row key={c.id} sub={`${c.videoTitle}, ${clock(c.endMs - c.startMs)}`} value={item?.id === c.id ? <StatusPill tone="info">{playing ? t("laeuft") : t("ausgewaehlt")}</StatusPill> : undefined}>
            <span className={s.inline}>
              <Button variant="plain" onPress={() => select(c.id)} isDisabled={c.status !== "ready"}>{`${i + 1}. ${c.title}`}</Button>
              {data.canAnnotate && <>
                <Button variant="plain" aria-label={t("nachOben")} onPress={() => move(i, -1)} isDisabled={i === 0}>↑</Button>
                <Button variant="plain" aria-label={t("nachUnten")} onPress={() => move(i, 1)} isDisabled={i === data.items.length - 1}>↓</Button>
                <Button variant="plain" onPress={() => save(data.items.filter((x) => x.id !== c.id).map((x) => x.id))}>{t("entfernen")}</Button>
              </>}
            </span>
          </Row>
        ))}
      </GroupedList>
      {data.canAnnotate && (
        <Section title={t("playlistTeilen")}>
          <Surface>
            {audience && <SharePanel objectType="playlist" objectId={id} shares={data.shares ?? []} audience={audience} onChanged={load} />}
            <div className={s.controls}><Button variant="danger" onPress={remove}>{t("playlistLoeschen")}</Button></div>
          </Surface>
        </Section>
      )}
    </Shell>
  );
}
