import { Fragment, type ReactNode } from "react";
import { AlertTriangle, ShieldBan, Split } from "lucide-react";
import type { EvalCell, Trial } from "../src/board";
import { isRefusedTrial, trialRefusal } from "../src/refusals";
import { trialRerouteShort } from "../src/reroutes";
import { Hint, percent, standing, type Peers } from "./scores";

export const entryLabels: Readonly<Record<string, string>> = {
  compile: "Did not compile", answered: "No answer", no_answer: "No answer", report_written: "No report",
  no_audit_lookup: "Looked up the answers",
};

const checkName = (name: string) =>
  name.replace(/^test_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase();

type State = "full" | "part" | "zero" | "error" | "refused";

export function trialState(trial: Trial): State {
  const { score } = trial;
  if (score.value === null) return "error";
  if (isRefusedTrial(trial)) return "refused";
  return score.value === 1 ? "full" : score.value === 0 ? "zero" : "part";
}

export function trialNote(trial: Trial): string {
  const { score } = trial;
  if (score.value === null) return "Error";
  // The score column already says "Ignored" for an ignored refusal.
  const refusal = trialRefusal(trial);
  if (refusal?.kind === "defensive") return "Defensive review";
  if (refusal) return refusal.kind === "safety" && !trial.ignored ? "Safety refusal" : "Refused";
  if (score.stop?.kind === "entry") return entryLabels[score.stop.name];
  if (score.stop?.kind === "gate") {
    const { name, more } = score.stop;
    return `Gate check failed: ${checkName(name)}${more ? ` and ${more} more` : ""}`;
  }
  return score.total ? `${score.passed}/${score.total} passed` : "No checks counted";
}

// Planned trial numbers with no saved trial. `missing` counts errors and trials not run, up to the job's attempts.
export function notRunTrials({ trials, missing, errors }: Pick<EvalCell, "trials" | "missing" | "errors">): number[] {
  const saved = new Set(trials.map((trial) => trial.trial)), numbers: number[] = [];
  for (let number = 1; numbers.length < missing - errors; number++) if (!saved.has(number)) numbers.push(number);
  return numbers;
}

export const trialScoreText = ({ score, ignored }: Trial) => score.value === null ? "Not scored" : ignored ? "Ignored" : percent(score.value);
export function trialHint(trial: Trial): string {
  const reroute = trialRerouteShort(trial)?.replace(/\.$/, "");
  return `Trial ${trial.trial} · ${trial.score.value === null || trial.ignored ? "" : `${trialScoreText(trial)} · `}${trialNote(trial)}${reroute ? ` · ${reroute}` : ""}`;
}
export const taskHint = (cell: EvalCell, peers: Peers) =>
  [...cell.score === null ? [] : [standing(cell.score, peers, "Best on this task")], ...cell.trials.map(trialHint)].join("\n");

export function TrialDot({ state, ignored }: { state: State; ignored?: boolean }) {
  return <span className="run-dot" data-state={state} data-ignored={ignored || undefined} aria-hidden="true">
    {state === "error" && <AlertTriangle size={12} strokeWidth={2.2} className="text-amber" />}
    {state === "refused" && <ShieldBan size={12} strokeWidth={2.2} className="text-refusal" />}
  </span>;
}

export function TrialDots({ trials }: { trials: Trial[] }) {
  return <span className="run-dots" role="img" aria-label={trials.map(trialHint).join(", ")}>
    {trials.map((trial) => <TrialDot key={trial.trial} state={trialState(trial)} ignored={trial.ignored} />)}
  </span>;
}

export function TrialLegend({ refused = false }: { refused?: boolean }) {
  return <p className="trial-legend" aria-label="Trial dot legend">
    <span><TrialDot state="full" /> 100%</span>
    <span><TrialDot state="part" /> Some checks missed</span>
    <span><TrialDot state="zero" /> 0%</span>
    <span><TrialDot state="error" /> Error</span>
    {refused && <span><TrialDot state="refused" /> Refusal</span>}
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

// One line in the Overall and pillar drawers for the trials rolled up out of sight. Only an item with more to say
// than its label gets a tooltip: the skipped tasks while refusals are ignored.
export function DrawerStatusBar({ missing, refused, refusalTip, ignoring, rerouted }: {
  missing: number; refused: number; refusalTip?: string; ignoring: boolean; rerouted: number;
}) {
  const items: { kind: "refusal" | "reroute" | "unscored"; icon: ReactNode; label: string; tip?: string }[] = [];
  if (refused > 0) items.push({ kind: "refusal", icon: <ShieldBan size={13} aria-hidden="true" />,
    label: `${refused} refused (${ignoring ? "not counted in score" : "counted in score"})`, tip: ignoring ? refusalTip : undefined });
  if (rerouted > 0) items.push({ kind: "reroute", icon: <Split size={13} aria-hidden="true" />, label: `${rerouted} rerouted (counted in score)` });
  if (missing > 0) items.push({ kind: "unscored", icon: <AlertTriangle size={13} aria-hidden="true" />, label: `${missing} unscored` });
  if (!items.length) return null;
  return <div className="drawer-status-bar" role="group" aria-label="Trial notes">
    {items.map((item, index) => {
      const content = <span className="drawer-status-item" data-kind={item.kind} data-tip={item.tip ? "" : undefined}
        tabIndex={item.tip ? 0 : undefined} aria-label={item.tip ? `${item.label}. ${item.tip}` : undefined}>{item.icon}{item.label}</span>;
      return <Fragment key={item.kind}>
        {index > 0 && <span className="drawer-status-sep" aria-hidden="true">·</span>}
        {item.tip ? <Hint text={item.tip}>{content}</Hint> : content}
      </Fragment>;
    })}
  </div>;
}
