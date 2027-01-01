import { api, type Me } from "./api";
import { removeOnLogout } from "./push";
import { leaveRole } from "./shell/RoleSwitch";

/** Abmelden. `next`: Seite, die nach der nächsten Anmeldung aufgeht. */
export async function logout(me: Me | null, next?: string) {
  await removeOnLogout();
  if (me?.roleSwitch?.self) await leaveRole().catch(() => {}); // sonst bliebe die eigene Sitzung offen
  await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {});
  window.location.href = next ? `/?next=${encodeURIComponent(next)}` : "/";
}
