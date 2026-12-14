"use client";
import { ToggleButton, ToggleButtonGroup } from "react-aria-components";
import s from "./ui.module.css";

/** Segmentschalter statt Reitern und Filterknöpfen, 2–5 Optionen, genau eine gewählt. */
export function Segmented<K extends string>({ label, options, value, onChange }: {
  label: string; options: { id: K; label: string }[]; value: K; onChange: (v: K) => void;
}) {
  return (
    <ToggleButtonGroup aria-label={label} className={s.segmented} selectionMode="single" disallowEmptySelection
      selectedKeys={[value]} onSelectionChange={(keys) => { const k = [...keys][0]; if (k !== undefined) onChange(k as K); }}>
      {options.map((o) => <ToggleButton key={o.id} id={o.id} className={s.segment}>{o.label}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}
