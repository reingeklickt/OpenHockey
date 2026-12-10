import { textLink } from "../lib/ui";

export default function NotFound() {
  return (
    <main>
      <h1>Seite nicht gefunden</h1>
      <p>Diese Seite gibt es nicht oder du darfst sie nicht sehen.</p>
      <p><a href="/me" style={textLink}>Zu den Terminen</a></p>
    </main>
  );
}
