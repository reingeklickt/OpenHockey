"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import s from "./ui.module.css";

interface ToastItem { id: number; message: string; undo?: () => Promise<unknown> | void; key?: string }
/** key: eine neue Meldung mit gleichem Schlüssel (z. B. dieselbe Antwort) ersetzt die ältere samt ihrem veralteten Rückgängig. */
interface Ctx { show: (message: string, undo?: ToastItem["undo"], key?: string) => void }
const ToastContext = createContext<Ctx>({ show: () => {} });
const DURATION = 8000;

/**
 * Meldung mit Rückgängig (DESIGN.md): erscheint unten, verschwindet nach 8 s, bleibt stehen, solange Maus oder Fokus
 * darauf liegen, wird über eine höfliche Live-Region angesagt (wie role="status"; die Region trägt die Rolle
 * nicht selbst, damit eine leere Region nicht als zweite Statusmeldung der Seite zählt). Lebt in der Shell, damit sie einen Seitenwechsel übersteht.
 * Schlägt Rückgängig fehl, kommt eine Fehlermeldung statt eines stillen Fehlers.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("ui");
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const show = useCallback<Ctx["show"]>((message, undo, key) => {
    const id = next.current++;
    setItems((l) => [...l.filter((t) => !key || t.key !== key).slice(-2), { id, message, undo, key }]);
  }, []);
  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <section className={s.toastRegion} aria-live="polite" aria-label={t("meldungen")}>
        {items.map((x) => <Toast key={x.id} item={x} onClose={() => dismiss(x.id)} onUndoFailed={() => show(t("rueckgaengigFehler"))} />)}
      </section>
    </ToastContext.Provider>
  );
}

function Toast({ item, onClose, onUndoFailed }: { item: ToastItem; onClose: () => void; onUndoFailed: () => void }) {
  const t = useTranslations("ui");
  const [paused, setPaused] = useState(false);
  // Neue Meldungen dürfen die Zeit der älteren nicht neu starten: onClose ist bei jedem Rendern neu, darum über eine Ref.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => close.current(), DURATION);
    return () => clearTimeout(timer);
  }, [paused]);
  return (
    <div className={s.toast} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <span className={s.toastText}>{item.message}</span>
      {item.undo && (
        <button type="button" className={s.toastAction} onClick={async () => {
          onClose();
          try { await item.undo!(); } catch { onUndoFailed(); }
        }}>{t("rueckgaengig")}</button>
      )}
      <button type="button" className={s.toastClose} aria-label={t("meldungSchliessen")} onClick={onClose}><X size={18} aria-hidden /></button>
    </div>
  );
}

export const useToast = () => useContext(ToastContext);
