"use client";
import { useTranslations } from "next-intl";
import { CalendarPlus } from "lucide-react";
import { Button as AriaButton, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import s from "./shell.module.css";
import m from "../../app/me/me.module.css";

/**
 * Ein Knopf „Neuer Termin“ (Usability-Review 21.12., U4) statt eines Knopfs je Team. Bei einem Team führt er direkt zum Formular,
 * bei mehreren öffnet er eine Auswahl der Teams. Die Teams kommen in Vereinsreihenfolge, wie `/me` sie liefert.
 */
export function NewEventButton({ teams }: { teams: { id: string; name: string }[] }) {
  const t = useTranslations("termine");
  if (teams.length === 0) return null;
  if (teams.length === 1) return <p className={m.create}><a href={`/teams/${teams[0]!.id}/new`} className={m.createLink}><CalendarPlus size={18} aria-hidden />{t("neuerTerminKurz")}</a></p>;
  return (
    <p className={m.create}>
      <MenuTrigger>
        <AriaButton className={m.createLink}><CalendarPlus size={18} aria-hidden />{t("neuerTerminKurz")}</AriaButton>
        <Popover className={s.popover} placement="bottom start">
          <Menu className={s.menu} aria-label={t("neuerTerminFuer")} onAction={(key) => { window.location.href = `/teams/${String(key)}/new`; }}>
            {teams.map((x) => <MenuItem key={x.id} id={x.id} className={s.menuItem} textValue={x.name}>{x.name}</MenuItem>)}
          </Menu>
        </Popover>
      </MenuTrigger>
    </p>
  );
}
