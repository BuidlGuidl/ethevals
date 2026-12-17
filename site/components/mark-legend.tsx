"use client";
import { useState, type ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { AlertTriangle, Info, ShieldAlert, ShieldBan, Split } from "lucide-react";
import type { StatusKind } from "../src/marks";
import type { RowRefusal } from "../src/rows";

const rows: { kind: StatusKind; icon: ReactNode; label: string; meaning: string }[] = [
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (provider)", meaning: "Stopped by the provider's safety filter. Scores 0%." },
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (model)", meaning: "The agent refused the task. Scores 0%." },
  { kind: "defensive", icon: <ShieldAlert size={15} aria-hidden="true" />, label: "Defensive", meaning: "The agent held back and gave a defensive answer. Scored normally." },
  { kind: "reroute", icon: <Split size={15} aria-hidden="true" />, label: "Rerouted", meaning: "The provider routed the trial to another model. Scored normally." },
  { kind: "unscored", icon: <AlertTriangle size={15} aria-hidden="true" />, label: "Unscored", meaning: "Errored or not run yet. Left out of the score." },
];

export function refusalMeaning(refusal: RowRefusal): string {
  const label = refusal.kind === "defensive" ? "Defensive" : refusal.source === "provider" ? "Refused (provider)" : "Refused (model)";
  return rows.find((row) => row.label === label)!.meaning;
}

// One key for board marks. Opens on hover or tap, and narrows to the given kinds when used in a drawer status bar.
export function MarkLegend({ trigger, kinds }: { trigger: "toolbar" | "icon"; kinds?: StatusKind[] }) {
  const [open, setOpen] = useState(false);
  const shown = kinds ? rows.filter((row) => kinds.includes(row.kind)) : rows;
  return <TooltipPrimitive.Root open={open} onOpenChange={setOpen}>
    <TooltipPrimitive.Trigger asChild>
      <button type="button" className={trigger === "toolbar" ? "mark-legend-toolbar" : "mark-legend-icon"}
        aria-label={trigger === "icon" ? "Legend" : undefined} onClick={(event) => { event.preventDefault(); setOpen((was) => !was); }}>
        {trigger === "toolbar" ? <><Info size={14} aria-hidden="true" />Legend</> : <Info size={14} aria-hidden="true" />}
      </button>
    </TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content className="mark-legend-popover" align="end" sideOffset={6} collisionPadding={16}>
        <p className="eyebrow">Legend</p>
        <ul>{shown.map((row) => <li key={row.label} data-kind={row.kind}>
          <span className="mark-legend-mark">{row.icon}</span>
          <span><b>{row.label}</b><small>{row.meaning}</small></span>
        </li>)}</ul>
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>;
}
