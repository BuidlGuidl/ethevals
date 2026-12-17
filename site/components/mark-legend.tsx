"use client";
import type { ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AlertTriangle, HelpCircle, Info, ShieldAlert, ShieldBan, Split } from "lucide-react";

const rows: { kind: string; icon: ReactNode; label: string; meaning: string; score: string }[] = [
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (provider)", meaning: "Stopped by the provider's safety filter.", score: "0%" },
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (model)", meaning: "The agent refused the task.", score: "0%" },
  { kind: "defensive", icon: <ShieldAlert size={15} aria-hidden="true" />, label: "Defensive", meaning: "The agent held back on the task and gave a defensive answer.", score: "By checks" },
  { kind: "reroute", icon: <Split size={15} aria-hidden="true" />, label: "Rerouted", meaning: "The provider routed the trial to another model.", score: "Scored" },
  { kind: "unscored", icon: <AlertTriangle size={15} aria-hidden="true" />, label: "Unscored", meaning: "Errored or not run yet.", score: "Excluded" },
];

// One key for every mark on the board. The toolbar Legend portals to the body. The drawer's Legend renders in place,
// inside the drawer's dialog, so the dialog's scroll lock and focus trap let it scroll and take focus, and Escape closes it first.
export function MarkLegend({ trigger }: { trigger: "toolbar" | "icon" }) {
  const content = <Popover.Content className="mark-legend-popover" aria-label="Legend" align="end" sideOffset={6} collisionPadding={16}>
    <p className="eyebrow">Legend</p>
    <ul>{rows.map((row) => <li key={row.label} data-kind={row.kind}>
      <span className="mark-legend-mark">{row.icon}</span>
      <span><b>{row.label}</b><small>{row.meaning}</small></span>
      <span className="mark-legend-score">{row.score}</span>
    </li>)}</ul>
  </Popover.Content>;
  return <Popover.Root>
    <Popover.Trigger className={trigger === "toolbar" ? "mark-legend-toolbar" : "mark-legend-icon"} aria-label={trigger === "icon" ? "Legend" : undefined}>
      {trigger === "toolbar" ? <><Info size={14} aria-hidden="true" />Legend</> : <HelpCircle size={14} aria-hidden="true" />}
    </Popover.Trigger>
    {trigger === "toolbar" ? <Popover.Portal>{content}</Popover.Portal> : content}
  </Popover.Root>;
}
