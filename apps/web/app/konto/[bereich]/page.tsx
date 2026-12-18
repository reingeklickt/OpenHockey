"use client";
import { useParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useMe } from "../../../lib/api";
import { Loading, Notice, Shell } from "../../../lib/ui";
import { BEREICHE } from "../bereiche";
import a from "../../ansichten.module.css";
import k from "../konto.module.css";

/** Eine Unterseite von „Mein Konto“. Der Abschnitt bringt seinen eigenen Titel als Bereich mit (für Screenreader und Tests). */
export default function KontoBereich() {
  const { bereich } = useParams<{ bereich: string }>();
  const me = useMe();
  const b = BEREICHE.find((x) => x.slug === bereich);
  return (
    <Shell title={b?.title ?? "Mein Konto"}>
      <a href="/konto" className={a.back}><ChevronLeft size={18} aria-hidden />Mein Konto</a>
      {!b ? <Notice tone="error">Diese Seite gibt es nicht.</Notice> : !me ? <Loading /> : <div className={k.sub}>{b.render(me)}</div>}
    </Shell>
  );
}
