"use client";

import { Fragment } from "react";
import { AlertTriangle, ShieldBan, Split } from "lucide-react";
import { Hint, TipBody, tokens, unscored } from "../scores";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { sentences } from "../../src/refusals";
import { trialRerouteSentence, trialRerouteShort, type Reroute } from "./data";

// Board-level reroute corner mark (or inline on Compare). Uses the same bulleted tooltip shape as RefusalMark.
export function RerouteMark({ lines, inline = false }: { lines: string[]; inline?: boolean }) {
  return <Tooltip disableHoverableContent><TooltipTrigger asChild>
    <span className={inline ? "reroute-info reroute-inline-mark" : "reroute-info"} role="img" aria-label={sentences(lines)} tabIndex={0}>
      <Split aria-hidden="true" />
    </span>
  </TooltipTrigger><TooltipContent className="tip max-w-[min(90vw,480px)]" data-reroute><TipBody bullets={lines} /></TooltipContent></Tooltip>;
}

// Single unified neutral status bar for Overall and Pillar drawers (replaces stacked colored banners).
export function DrawerStatusBar({ missing, refused, refusalBanner, ignoring, rerouted }: {
  missing: number; refused: number; refusalBanner?: string; ignoring: boolean; rerouted: number;
}) {
  const items: { key: string; kind: "refusal" | "reroute" | "unscored"; icon: React.ReactNode; label: string; tip: string }[] = [];
  if (refused > 0 && refusalBanner) {
    items.push({
      key: "refusal", kind: "refusal",
      icon: <ShieldBan size={13} aria-hidden="true" />,
      label: `${refused} refused (${ignoring ? "not counted in score" : "counted as 0%"})`,
      tip: refusalBanner,
    });
  }
  if (rerouted > 0) {
    items.push({
      key: "reroute", kind: "reroute",
      icon: <Split size={13} aria-hidden="true" />,
      label: `${rerouted} rerouted (counted in score)`,
      tip: `${rerouted} ${rerouted === 1 ? "trial was" : "trials were"} rerouted to another model. ${rerouted === 1 ? "It counts" : rerouted === 2 ? "Both count" : "All count"} in the score.`,
    });
  }
  if (missing > 0) {
    items.push({
      key: "unscored", kind: "unscored",
      icon: <AlertTriangle size={13} aria-hidden="true" />,
      label: `${missing} unscored (not counted in score)`,
      tip: unscored(missing),
    });
  }
  if (!items.length) return null;
  return <div className="drawer-status-bar" role="status" aria-label="Trial notes">
    {items.map((item, index) => <Fragment key={item.key}>
      {index > 0 && <span className="drawer-status-sep" aria-hidden="true">·</span>}
      <Hint text={item.tip}>
        <span className="drawer-status-item" data-kind={item.kind} tabIndex={0} aria-label={item.tip}>
          {item.icon}{item.label}
        </span>
      </Hint>
    </Fragment>)}
  </div>;
}

// Small Split icon beside "Trial N" in the Task drawer trials table and Trial switcher.
export function TrialRerouteIcon({ route, interactive = true }: { route: Reroute; interactive?: boolean }) {
  const tip = trialRerouteShort(route);
  if (!interactive) {
    return <span className="trial-reroute-icon" title={tip} aria-label={tip}><Split size={11} strokeWidth={2.4} aria-hidden="true" /></span>;
  }
  return <Hint text={tip}>
    <span className="trial-reroute-icon trial-reroute-tip" role="img" aria-label={tip} tabIndex={0}>
      <Split size={12} strokeWidth={2.3} aria-hidden="true" />
    </span>
  </Hint>;
}

// One plain reroute note in the Trial view, matching the refusal note's quiet footprint.
export function TrialRerouteNote({ route }: { route: Reroute }) {
  return <p className="reroute-note"><Split size={14} aria-hidden="true" />{trialRerouteSentence(route)}</p>;
}

// Optional collapsed generic model breakdown from Harbor's step.model_name, placed at the bottom of the Trial view.
export function TrialModelBreakdown({ route }: { route: Reroute }) {
  const models = route.models;
  if (!models?.length) return null;
  const totalSteps = models.reduce((sum, entry) => sum + entry.steps, 0);
  return <details className="reroute-disclosure">
    <summary>Model breakdown <span>{models.length} models · {totalSteps} steps</span></summary>
    <div className="reroute-table-wrap">
      <table className="reroute-models-table">
        <thead><tr><th scope="col">Model</th><th scope="col">First step</th><th scope="col">Steps</th><th scope="col">Tokens</th></tr></thead>
        <tbody>{models.map((entry, index) => <tr key={`${entry.model}-${entry.firstStep}`} data-fallback={index > 0 || undefined}>
          <td>{entry.model}</td><td>step {entry.firstStep}</td><td>{entry.steps}</td><td>{tokens(entry.tokens)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}
