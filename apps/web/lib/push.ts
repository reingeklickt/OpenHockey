"use client";
import { tx } from "./locale";
import { api, ApiError } from "./api";

const PENDING_KEY = "oh-push-pending-delete"; // Endpunkt, dessen Löschen beim Abmelden nicht geklappt hat (z. B. ohne Netz)
const SYNC_KEY = "oh-push-synced"; // pro Browser-Sitzung und Konto einmal abgleichen
const OWNER_KEY = "oh-push-owner"; // Konto, dem das Push-Abo dieses Browsers zuletzt zugeordnet wurde

export interface PushConfig { enabled: boolean; publicKey: string | null }
export type PushState =
  | { kind: "loading" }
  | { kind: "hidden" } // kein PushManager oder vom Server nicht eingerichtet
  | { kind: "ios-install" } // iPhone/iPad im normalen Safari-Tab: erst zum Home-Bildschirm hinzufügen
  | { kind: "denied" }
  | { kind: "off" }
  | { kind: "on" };

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
export const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function toKey(b64url: string): Uint8Array {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob((b64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

/** Registriert den Service Worker (nur Push und Klick, kein Cache). Fehler sind unkritisch. */
export function registerServiceWorker() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

async function registration() {
  return navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready);
}

function label() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : tx()("allgemein.geraet");
  const br = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return `${os} ${br}`.trim();
}

function putBody(sub: PushSubscription) {
  const j = sub.toJSON();
  return { endpoint: j.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth }, deviceLabel: label() };
}

/** Ordnet das Abo dem angemeldeten Konto zu und merkt sich, wem es gehört (`dropForeignPush`). */
async function claim(sub: PushSubscription, userId: string | null) {
  await api("/push-subscriptions", { method: "PUT", body: putBody(sub) });
  if (userId) localStorage.setItem(OWNER_KEY, userId); else localStorage.removeItem(OWNER_KEY);
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? { kind: "ios-install" } : { kind: "hidden" };
  const cfg = await api<PushConfig>("/push/config");
  if (!cfg.enabled) return { kind: "hidden" };
  if (isIos() && !isStandalone()) return { kind: "ios-install" };
  if (Notification.permission === "denied") return { kind: "denied" };
  const sub = await (await registration()).pushManager.getSubscription();
  return { kind: sub && Notification.permission === "granted" ? "on" : "off" };
}

/** Nur aus einem Tipp heraus aufrufen (iOS verlangt das). Wirft bei Ablehnung. */
export async function enableOnThisDevice(): Promise<void> {
  const cfg = await api<PushConfig>("/push/config");
  if (!cfg.enabled || !cfg.publicKey) throw new Error(tx()("push.nichtEingerichtet"));
  if ((await Notification.requestPermission()) !== "granted") throw new Error(tx()("push.keineBerechtigung"));
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  const key = toKey(cfg.publicKey);
  // Anderer öffentlicher Schlüssel (Instanz wurde umgestellt): neu abonnieren.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  await claim(sub, sessionStorage.getItem(SYNC_KEY));
}

export async function disableOnThisDevice(): Promise<void> {
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await api("/push-subscriptions", { method: "DELETE", body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}

/**
 * Beim Abmelden VOR dem signOut aufrufen (die Anfrage braucht die Sitzung). Löscht das Abo serverseitig und im Browser.
 * Geht das Löschen schief (kein Netz), bleibt ein Merkzeichen, das beim nächsten Abgleich wiederholt wird.
 */
export async function removeOnLogout(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
    if (!sub) return;
    try { await api("/push-subscriptions", { method: "DELETE", body: { endpoint: sub.endpoint } }); localStorage.removeItem(PENDING_KEY); }
    catch { localStorage.setItem(PENDING_KEY, sub.endpoint); }
    await sub.unsubscribe().catch(() => {});
  } catch { /* Abmelden darf nie an Push scheitern */ }
}

/**
 * Nach dem Login (einmal je Sitzung und Konto): Hat der Browser ein Abo und ist die Berechtigung erteilt, wird es dem
 * angemeldeten Konto zugeordnet (der Server übernimmt Endpunkte anderer Konten). Offene Löschungen werden wiederholt.
 */
export async function syncAfterLogin(userId: string): Promise<void> {
  try {
    if (!pushSupported() || sessionStorage.getItem(SYNC_KEY) === userId) return;
    sessionStorage.setItem(SYNC_KEY, userId);
    const cfg = await api<PushConfig>("/push/config");
    if (!cfg.enabled || !cfg.publicKey) return;
    const pending = localStorage.getItem(PENDING_KEY);
    if (pending) { await api("/push-subscriptions", { method: "DELETE", body: { endpoint: pending } }).then(() => localStorage.removeItem(PENDING_KEY)).catch(() => {}); }
    if (Notification.permission !== "granted") return;
    const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
    if (!sub || sub.endpoint === pending) return;
    if (!sameKey(sub.options.applicationServerKey, toKey(cfg.publicKey))) { await sub.unsubscribe(); return; }
    await claim(sub, userId);
  } catch (e) { if (!(e instanceof ApiError)) console.warn("Push-Abgleich fehlgeschlagen"); }
}

/**
 * M26: Mit dem Vereinskonto darf die Anmeldung das Gerät nicht übernehmen. Gehört das Push-Abo einer anderen Person, die sich nicht
 * abgemeldet hat, endet es hier im Browser, damit deren Meldungen nicht bei der angemeldeten Person ankommen.
 */
export async function dropForeignPush(userId: string): Promise<void> {
  if (!pushSupported() || localStorage.getItem(OWNER_KEY) === userId) return;
  const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  await sub?.unsubscribe();
}
