"use client";
import type { ReactNode, Ref } from "react";
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from "react-aria-components";
import s from "./ui.module.css";

type Variant = "primary" | "secondary" | "plain" | "danger" | "dangerSolid";

/** Primär = Vereinsfarbe, Sekundär = 12 % Vereinsfarbe, Gefahr nur für nicht umkehrbare Aktionen. Mindestens 44 px hoch. */
export function Button({ variant = "secondary", className, children, ...rest }: Omit<AriaButtonProps, "children" | "className"> & { variant?: Variant; className?: string; children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return <AriaButton {...rest} className={[s.button, s[variant], className].filter(Boolean).join(" ")}>{children}</AriaButton>;
}
