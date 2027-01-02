"use client";
import { useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import { api, ApiError } from "./api";
import { newUuid } from "./uuid";

/**
 * POST für Vorgänge mit Geld. Kommt keine Antwort, weiß niemand, ob es geklappt hat: Dann bleibt der `Idempotency-Key` für den nächsten
 * Versuch gleich, und der Server antwortet wie beim ersten Mal, statt doppelt zu schreiben. Hat die Person inzwischen die Angaben geändert,
 * lehnt er ab. Erst eine klare Antwort (Erfolg oder Ablehnung) gibt den Schlüssel frei.
 */
export function useMoneyPost() {
  const t = useTranslations("finanzen");
  const keys = useRef(new Map<string, string>());
  return useCallback(async <T,>(path: string, body?: unknown): Promise<T> => {
    const key = keys.current.get(path) ?? newUuid();
    keys.current.set(path, key);
    try {
      const r = await api<T>(path, { method: "POST", body, key });
      keys.current.delete(path);
      return r;
    } catch (e) {
      if (e instanceof ApiError && 0 < e.status && e.status < 500) { keys.current.delete(path); throw e; }
      throw new Error(t("unklar"), { cause: e });
    }
  }, [t]);
}
