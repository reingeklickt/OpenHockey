import { NotFoundException, SetMetadata } from "@nestjs/common";
import type { ActorContext, ModuleId } from "@openhockey/shared";

export const MODULE_KEY = "openhockey:module";

/**
 * M11: Endpunkt (Methode oder ganzer Controller) gehört zu einem Modul. Ist es im aktiven Verein aus, antwortet die API 404.
 * Geprüft im AuthGuard, direkt nach dem Laden des Rechte-Kontexts (Name bewusst nicht `@Module`: das ist der NestJS-Decorator).
 */
export const RequiresModule = (id: ModuleId) => SetMetadata(MODULE_KEY, id);

export const MODULE_OFF_TEXT = "Dieser Bereich ist im Verein ausgeschaltet.";

/** Für Prüfungen innerhalb eines Endpunkts, der nur teilweise zu einem Modul gehört (z. B. Halle am Termin). */
export function assertModule(a: ActorContext, id: ModuleId) {
  if (!a.modules.has(id)) throw new NotFoundException(MODULE_OFF_TEXT);
}

export const ACCOUNT_KEY = "openhockey:account";

/**
 * M26: Endpunkt (Methode oder ganzer Controller) betrifft das ganze Konto über alle Vereine. Eine Anmeldung mit dem Vereinskonto gilt nur
 * für einen Verein und kommt hier nicht hinein. `office-session.test.ts` verlangt die Angabe an jeder Route ohne Vereinskontext.
 */
export const AccountRoute = () => SetMetadata(ACCOUNT_KEY, true);
export const PASSWORD_ONLY_TEXT = "Dafür bitte mit dem Passwort anmelden. Die Anmeldung mit dem Vereinskonto gilt nur für diesen Verein.";
