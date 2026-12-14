import { Plain } from "../lib/ui";
import s from "../lib/shell/plain.module.css";

export default function NotFound() {
  return (
    <Plain title="Seite nicht gefunden">
      <p>Diese Seite gibt es nicht oder du darfst sie nicht sehen. Vielleicht ist der Link alt oder der Termin wurde gelöscht.</p>
      <p className={s.links}><a href="/me">Zu den Terminen</a></p>
    </Plain>
  );
}
