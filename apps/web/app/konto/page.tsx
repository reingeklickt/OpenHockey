"use client";
import { useMe } from "../../lib/api";
import { GroupedList, Loading, Row, Section, Shell, WhoSees } from "../../lib/ui";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";
import { ContactSettings } from "../../lib/ContactSettings";

/** M9: Persönliches an einem Ort (Benachrichtigungen, Kontaktdaten, Kalender-Abo, Elternzugang, Meine Daten), damit „Termine“ nur Termine zeigt. */
export default function Konto() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  return (
    <Shell title="Mein Konto">
      {!me ? <Loading /> : <>
        {me.club && me.kids.length > 0 && (
          // QA M10 ISSUE-001: Eltern und Spieler mit eigenem Konto kommen hier zum Profil (sportliche Angaben selbst pflegen).
          <Section title="Spielerprofil">
            <GroupedList footer={<WhoSees>Teams, Beteiligung und sportliche Angaben. Was ihr selbst pflegen dürft, legt der Verein fest.</WhoSees>}>
              {me.kids.map((k) => <Row key={k.id} href={`/spieler/${k.id}`}>{k.firstName}</Row>)}
            </GroupedList>
          </Section>
        )}
        <NotificationSettings me={me} />
        {me.club && <ContactSettings email={me.user.email} />}
        {me.club && <CalendarFeed tz={tz} />}
        {me.club && <ParentAccess />}
        <PrivacySettings me={me} />
      </>}
    </Shell>
  );
}
