"use client";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { useTranslations } from "next-intl";
import { Button } from "./Button";
import s from "./ui.module.css";

interface Ask { title: string; message: ReactNode; confirm: string; danger?: boolean; /** Sonst „Abbrechen“. */ cancel?: string;
  /** Fokus zuerst auf „Abbrechen“, auch ohne `danger`: für endgültige Schritte, die nichts zerstören (Rechnung ausstellen). */
  careful?: boolean }
const ConfirmContext = createContext<(a: Ask) => Promise<boolean>>(async () => false);

/**
 * Rückfrage nur für Dinge, die sich nicht rückgängig machen lassen (Mails an alle, Löschen), DESIGN.md „Do's and Don'ts“.
 * Ersetzt das Browser-confirm(): gleiche Schrift, Fokus bleibt im Dialog, Esc bricht ab.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("ui");
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolve = useRef<(v: boolean) => void>(() => {});
  const confirm = useCallback((a: Ask) => new Promise<boolean>((res) => { resolve.current = res; setAsk(a); }), []);
  const close = (v: boolean) => { resolve.current(v); setAsk(null); };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ModalOverlay className={s.overlay} isOpen={!!ask} onOpenChange={(o) => { if (!o) close(false); }} isDismissable>
        <Modal className={s.modal}>
          <Dialog role="alertdialog" className={s.dialog}>
            {ask && <>
              <Heading slot="title" className={s.dialogTitle}>{ask.title}</Heading>
              <div className={s.dialogText}>{ask.message}</div>
              <div className={s.dialogActions}>
                {/* Bei Löschen o. ä. liegt der Fokus auf Abbrechen, damit ein versehentliches Enter nichts zerstört. */}
                <Button variant="secondary" onPress={() => close(false)} autoFocus={!!ask.danger || !!ask.careful}>{ask.cancel ?? t("abbrechen")}</Button>
                <Button variant={ask.danger ? "dangerSolid" : "primary"} onPress={() => close(true)} autoFocus={!ask.danger && !ask.careful}>{ask.confirm}</Button>
              </div>
            </>}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);
