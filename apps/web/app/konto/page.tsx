"use client";
import { useMe } from "../../lib/api";
import { Loading, Shell } from "../../lib/ui";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";

/** M9: Persönliches an einem Ort (Benachrichtigungen, Kalender-Abo, Elternzugang, Meine Daten), damit „Termine“ nur Termine zeigt. */
export default function Konto() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  return (
    <Shell title="Mein Konto">
      {!me ? <Loading /> : <>
        <NotificationSettings me={me} />
        {me.club && <CalendarFeed tz={tz} />}
        {me.club && <ParentAccess />}
        <PrivacySettings me={me} />
      </>}
    </Shell>
  );
}
