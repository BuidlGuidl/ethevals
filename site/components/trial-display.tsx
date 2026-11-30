import { AlertTriangle, ShieldBan, Shuffle } from "lucide-react";
import type { EvalCell, Trial } from "../src/board";
import { isRefusedTrial } from "../src/refusals";
import { percent, standing, type Peers } from "./scores";
import { rerouteOf } from "./reroute-prototype/data";
import { EchoGlyph, type DotMark } from "./reroute-prototype/variants";

export const entryLabels: Readonly<Record<string, string>> = {
  compile: "Did not compile", answered: "No answer", no_answer: "No answer", report_written: "No report",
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
  if (isRefusedTrial(trial)) return trial.ignored ? "Refused" : "Safety refusal";
  if (score.stop?.kind === "entry") return entryLabels[score.stop.name];
  if (score.stop?.kind === "gate") {
    const { name, more } = score.stop;
    return `Gate check failed: ${checkName(name)}${more ? ` and ${more} more` : ""}`;
  }
  return score.total ? `${score.passed} of ${score.total} passed` : "No checks counted";
}

// Planned trial numbers with no saved trial. `missing` counts errors and trials not run, up to the job's attempts.
export function notRunTrials({ trials, missing, errors }: Pick<EvalCell, "trials" | "missing" | "errors">): number[] {
  const saved = new Set(trials.map((trial) => trial.trial)), numbers: number[] = [];
  for (let number = 1; numbers.length < missing - errors; number++) if (!saved.has(number)) numbers.push(number);
  return numbers;
}

export const trialScoreText = ({ score, ignored }: Trial) => score.value === null ? "Not scored" : ignored ? "Ignored" : percent(score.value);
export const trialHint = (trial: Trial) =>
  `Trial ${trial.trial} · ${trial.score.value === null || trial.ignored ? "" : `${trialScoreText(trial)} · `}${trialNote(trial)}`;
export const taskHint = (cell: EvalCell, peers: Peers) =>
  [...cell.score === null ? [] : [standing(cell.score, peers, "Best on this task")], ...cell.trials.map(trialHint)].join("\n");

// `mark` is the reroute prototype's addition to a rerouted trial's dot: a Shuffle beside it or a lime echo behind it.
export function TrialDot({ state, ignored, mark }: { state: State; ignored?: boolean; mark?: DotMark }) {
  const dot = <span className="run-dot" data-state={state} data-ignored={ignored || undefined} data-echo={mark === "echo" || undefined} aria-hidden="true">
    {state === "error" && <AlertTriangle size={12} strokeWidth={2.2} className="text-amber" />}
    {state === "refused" && <ShieldBan size={12} strokeWidth={2.2} className="text-refusal" />}
  </span>;
  return mark === "detour" ? <span className="run-dot-pair" aria-hidden="true">{dot}<Shuffle size={10} strokeWidth={2.4} /></span> : dot;
}

export function TrialDots({ trials, mark }: { trials: Trial[]; mark?: DotMark }) {
  return <span className="run-dots" role="img" aria-label={trials.map((trial) => `${trialHint(trial)}${mark && rerouteOf(trial) ? " · rerouted" : ""}`).join(", ")}>
    {trials.map((trial) => <TrialDot key={trial.trial} state={trialState(trial)} ignored={trial.ignored} mark={rerouteOf(trial) ? mark : undefined} />)}
  </span>;
}

export function TrialLegend({ refused = false, rerouted }: { refused?: boolean; rerouted?: DotMark }) {
  return <p className="trial-legend" aria-label="Trial dot legend">
    <span><TrialDot state="full" /> 100%</span>
    <span><TrialDot state="part" /> Some checks missed</span>
    <span><TrialDot state="zero" /> 0%</span>
    <span><TrialDot state="error" /> Error</span>
    {refused && <span><TrialDot state="refused" /> Safety refusal</span>}
    {rerouted === "detour" && <span className="legend-detour"><Shuffle size={12} strokeWidth={2.4} aria-hidden="true" /> Rerouted</span>}
    {rerouted === "echo" && <span><EchoGlyph size={12} /> Rerouted to another model</span>}
  </p>;
}
