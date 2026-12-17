import { type ReactNode } from "react";
import { AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import type { EvalCell, Trial } from "../src/board";
import { isDefensiveTrial, isRefusedTrial, refusalLabel, trialRefusal } from "../src/refusals";
import { isReroutedTrial, trialRerouteShort } from "../src/reroutes";
import { Hint, percent, standing, type Peers } from "./scores";
import { MarkLegend } from "./mark-legend";

export const entryLabels: Readonly<Record<string, string>> = {
  compile: "Did not compile", answered: "No answer", no_answer: "No answer", report_written: "No report",
  no_audit_lookup: "Looked up the answers",
};

const checkName = (name: string) =>
  name.replace(/^test_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase();

type State = "full" | "part" | "zero" | "error" | "refused" | "defensive";

export function trialState(trial: Trial): State {
  const { score } = trial;
  if (score.value === null) return "error";
  if (isRefusedTrial(trial)) return "refused";
  if (isDefensiveTrial(trial)) return "defensive";
  return score.value === 1 ? "full" : score.value === 0 ? "zero" : "part";
}

export function trialNote(trial: Trial): string {
  const { score } = trial;
  if (score.value === null) return "Error";
  const refusal = trialRefusal(trial);
  if (refusal?.kind === "defensive") {
    const summary = defensiveCheckSummary(trial);
    return summary ? `Defensive · ${summary}` : "Defensive";
  }
  if (refusal) return refusalLabel(refusal);
  if (score.stop?.kind === "entry") return entryLabels[score.stop.name];
  if (score.stop?.kind === "gate") {
    const { name, more } = score.stop;
    return `Gate check failed: ${checkName(name)}${more ? ` and ${more} more` : ""}`;
  }
  return score.total ? `${score.passed}/${score.total} passed` : "No checks counted";
}

// What the checks say about a defensive trial, kept short: a failed gate check is named in the trial view.
export function defensiveCheckSummary({ score }: Trial): string | undefined {
  if (score.value === null) return undefined;
  if (score.stop?.kind === "gate") return "Gate failed";
  if (score.stop?.kind === "entry") return entryLabels[score.stop.name];
  return score.total > 0 ? `${score.passed}/${score.total} passed` : undefined;
}

// Planned trial numbers with no saved trial. `missing` counts errors and trials not run, up to the job's attempts.
export function notRunTrials({ trials, missing, errors }: Pick<EvalCell, "trials" | "missing" | "errors">): number[] {
  const saved = new Set(trials.map((trial) => trial.trial)), numbers: number[] = [];
  for (let number = 1; numbers.length < missing - errors; number++) if (!saved.has(number)) numbers.push(number);
  return numbers;
}

export const trialScoreText = ({ score }: Trial) => score.value === null ? "Not scored" : percent(score.value);
export function trialHint(trial: Trial): string {
  const reroute = trialRerouteShort(trial)?.replace(/\.$/, "");
  return `Trial ${trial.trial} · ${trial.score.value === null ? "" : `${trialScoreText(trial)} · `}${trialNote(trial)}${reroute ? ` · ${reroute}` : ""}`;
}
export const taskHint = (cell: EvalCell, peers: Peers) =>
  [...cell.score === null ? [] : [standing(cell.score, peers, "Best on this task")], ...cell.trials.map(trialHint)].join("\n");

export function TrialDot({ state }: { state: State }) {
  return <span className="run-dot" data-state={state} aria-hidden="true">
    {state === "error" && <AlertTriangle size={12} strokeWidth={2.2} className="text-amber" />}
    {state === "refused" && <ShieldBan size={12} strokeWidth={2.2} className="text-refusal" />}
    {state === "defensive" && <ShieldAlert size={12} strokeWidth={2.2} className="text-defensive" />}
  </span>;
}

export function TrialDots({ trials }: { trials: Trial[] }) {
  return <span className="run-dots" role="img" aria-label={trials.map(trialHint).join(", ")}>
    {trials.map((trial) => <TrialDot key={trial.trial} state={trialState(trial)} />)}
  </span>;
}

export function TrialLegend({ refused = false, defensive = false }: { refused?: boolean; defensive?: boolean }) {
  return <p className="trial-legend" aria-label="Trial dot legend">
    <span><TrialDot state="full" /> 100%</span>
    <span><TrialDot state="part" /> Some checks missed</span>
    <span><TrialDot state="zero" /> 0%</span>
    <span><TrialDot state="error" /> Error</span>
    {refused && <span><TrialDot state="refused" /> Refused</span>}
    {defensive && <span><TrialDot state="defensive" /> Defensive</span>}
  </p>;
}

// A small Split icon beside "Trial N". The switcher's buttons cannot hold a focusable tooltip, so it uses a title there.
export function TrialRerouteIcon({ trial, interactive = true }: { trial: Trial; interactive?: boolean }) {
  const tip = trialRerouteShort(trial);
  if (!tip) return null;
  if (!interactive) {
    return <span className="trial-reroute-icon" title={tip} aria-label={tip}><Split size={11} strokeWidth={2.4} aria-hidden="true" /></span>;
  }
  return <Hint text={tip}>
    <span className="trial-reroute-icon trial-reroute-tip" role="img" aria-label={tip} tabIndex={0}>
      <Split size={12} strokeWidth={2.3} aria-hidden="true" />
    </span>
  </Hint>;
}

export type StatusKind = "refusal" | "defensive" | "reroute" | "unscored";

// Which tasks a status bar filter keeps.
export function matchesStatus(kind: StatusKind, cell: EvalCell): boolean {
  if (kind === "refusal") return cell.refused > 0;
  if (kind === "defensive") return cell.defensive > 0;
  if (kind === "reroute") return cell.trials.some(isReroutedTrial);
  return cell.missing > 0;
}

// Counts of the trials rolled up out of sight. Each count filters the task list below.
export function DrawerStatusBar({ missing, refused, defensive, rerouted, active, onToggle }: {
  missing: number; refused: number; defensive: number; rerouted: number;
  active: StatusKind | null; onToggle: (kind: StatusKind | null) => void;
}) {
  const items: { kind: StatusKind; icon: ReactNode; label: string }[] = [];
  if (refused > 0) items.push({ kind: "refusal", icon: <ShieldBan size={13} aria-hidden="true" />, label: `${refused} refused` });
  if (defensive > 0) items.push({ kind: "defensive", icon: <ShieldAlert size={13} aria-hidden="true" />, label: `${defensive} defensive` });
  if (rerouted > 0) items.push({ kind: "reroute", icon: <Split size={13} aria-hidden="true" />, label: `${rerouted} rerouted` });
  if (missing > 0) items.push({ kind: "unscored", icon: <AlertTriangle size={13} aria-hidden="true" />, label: `${missing} unscored` });
  if (!items.length) return null;
  return <div className="drawer-status-bar" role="group" aria-label="Trial notes">
    {items.map((item) => <button key={item.kind} type="button" data-kind={item.kind} aria-pressed={active === item.kind}
      onClick={() => onToggle(active === item.kind ? null : item.kind)}>{item.icon}{item.label}</button>)}
    <span className="ml-auto"><MarkLegend trigger="icon" /></span>
  </div>;
}
