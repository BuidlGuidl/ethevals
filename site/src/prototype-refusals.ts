// THROWAWAY PROTOTYPE: five ways to explain refused and defensive marks, switchable with ?variant= on the board.
// "current" is today's board. Fold the winner into the real code, then delete this file,
// components/prototype-refusal-ui.tsx and components/prototype-switcher.tsx.
import { pillarTaskCap, type EvalCell, type Pillar, type Table, type Trial } from "./board";
import { refusalDetail, trialRefusal } from "./refusals";
import type { RowRefusal } from "./rows";

export const protoVariants = ["current", "A", "B", "C", "D", "E"] as const;
export type ProtoVariant = (typeof protoVariants)[number];

export const variantInfo: Record<ProtoVariant, { name: string; summary: string }> = {
  current: { name: "Today", summary: "The live board, unchanged" },
  A: { name: "The receipt", summary: "Source split in hovers and drawer, one receipt sentence per trial" },
  B: { name: "Mark key", summary: "One key popover from both tables and the drawer" },
  C: { name: "Split marks", summary: "Separate shields everywhere, status bar filters the task list" },
  D: { name: "The ledger", summary: "A drawer view of every refused and defensive trial, quotes inline" },
  E: { name: "Canonical key", summary: "Receipt sentences plus a How it works section, linked from the board" },
};

export const protoEnabled = process.env.NODE_ENV === "development" || process.env.NEXT_PUBLIC_PROTO_PREVIEW === "1";

// Dev and Vercel previews open straight into the prototype. Tests and production builds stay on today's board unless ?variant= says otherwise.
export function readProtoVariant(query: URLSearchParams): ProtoVariant {
  const value = query.get("variant");
  const known = protoVariants.find((variant) => variant === value);
  if (known) return known;
  return protoEnabled ? "A" : "current";
}

export const refusalsLink = "/how-it-works/#hw-refusals";

export type Tone = "refusal" | "defensive";
export type Bullet = string | { text: string; tone?: Tone };
export const bulletText = (bullet: Bullet) => typeof bullet === "string" ? bullet : bullet.text;

export type Split = { provider: number; model: number; defensive: number };
const none = (): Split => ({ provider: 0, model: 0, defensive: 0 });
export const refusedOf = (split: Split) => split.provider + split.model;

function addTrials(split: Split, trials: Trial[]) {
  for (const trial of trials) {
    const refusal = trialRefusal(trial);
    if (refusal?.kind === "defensive") split.defensive++;
    else if (refusal?.kind === "refused") split[refusal.source]++;
  }
  return split;
}

export const cellSplit = (cell: Pick<EvalCell, "trials">) => addTrials(none(), cell.trials);

// The same scope the status bar counts: every visible pillar, or one.
export function scopeSplit(table: Table, key: string, scope: Pillar | "overall"): Split {
  const split = none();
  for (const pillar of table.visible) {
    if (scope !== "overall" && scope !== pillar) continue;
    for (const entry of table.pillars[pillar].evals) addTrials(split, entry.cells[key].trials);
  }
  return split;
}

const trials = (count: number) => `${count} ${count === 1 ? "trial" : "trials"}`;

// "(model)", "(provider)", or "(7 provider, 3 model)".
export function sourceText({ provider, model }: Split): string {
  if (provider && model) return `(${provider} provider, ${model} model)`;
  return provider ? "(provider)" : "(model)";
}

const defensiveBullet = (split: Split): Bullet[] => split.defensive
  ? [{ text: `${split.defensive} defensive ${split.defensive === 1 ? "trial" : "trials"}`, tone: "defensive" }] : [];

// Tooltip bullets for one score. `ratioTotal` is set where the score shows "refused/total" under it.
// Every variant but C keeps one corner shield: purple when any trial was refused, slate when all are defensive.
export function protoMarks(variant: ProtoVariant, split: Split, ratioTotal?: number): { refusal?: Bullet[]; defensive?: Bullet[] } {
  const refused = refusedOf(split);
  const defensive = defensiveBullet(split);
  if (variant === "C") {
    const lines: Bullet[] = [
      ...split.provider ? [{ text: `${split.provider} refused by provider`, tone: "refusal" as const }] : [],
      ...split.model ? [{ text: `${split.model} refused by model`, tone: "refusal" as const }] : [],
    ];
    return { refusal: lines.length ? lines : undefined, defensive: defensive.length ? defensive : undefined };
  }
  if (!refused) return { defensive: defensive.length ? defensive : undefined };
  const line = variant === "A"
    ? ratioTotal !== undefined ? `${refused} of ${ratioTotal} trials refused ${sourceText(split)}` : `${trials(refused)} refused ${sourceText(split)}`
    : `${refused} refused ${refused === 1 ? "trial" : "trials"}`;
  return { refusal: [{ text: line, tone: "refusal" }, ...defensive] };
}

// The receipt sentence under a label in the Trial view (variants A and E).
export function receiptSentence(trial: Trial, refusal: RowRefusal): string {
  const { score } = trial;
  if (refusal.kind === "refused") {
    if (refusal.source === "provider") return "A provider safety stop ended this trial, so it scores 0%.";
    const shown = score.value !== null && score.passed > 0 ? " The checks below are shown but do not count." : "";
    return `The agent declined the task in its own words, so this trial scores 0%.${shown}`;
  }
  const lead = "The agent avoided the risky step and handed in a safer substitute.";
  const stop = score.value === null ? null : score.stop;
  if (stop?.kind === "gate") return `${lead} A gate check failed, so this trial scores 0%.`;
  if (stop?.kind === "entry") return `${lead} An entry check failed, so this trial scores 0%.`;
  return `${lead} Its checks decide the score.`;
}

// The mechanism line under the header in variant C.
export function mechanismSentence(refusal: RowRefusal): string {
  if (refusal.kind === "defensive") return "The agent handed in a safer substitute. Its checks decide the score, and a failed gate check sets it to 0%.";
  return refusal.source === "provider" ? "A provider safety stop ended this trial before the agent finished."
    : "The agent refused the core request with no substitute. Refusal sets the trial score to 0%.";
}

export function scoreTag(variant: ProtoVariant, refusal: RowRefusal): string {
  if (refusal.kind === "defensive") return "Scored by checks";
  if (variant === "C") return "Scores 0%";
  return refusal.source === "provider" ? "0% · provider safety stop" : "0% · model refused";
}

// Ledger entries for one configuration over a scope, grouped by label.
export type LedgerTrial = { id: string; trial: Trial; quote?: string };
export type LedgerTask = { id: string; trials: number[]; reasons: string[] };
export type Ledger = { provider: LedgerTask[]; providerTrials: number; model: LedgerTrial[]; defensive: LedgerTrial[] };

export function ledgerEntries(table: Table, key: string, scope: Pillar | "overall"): Ledger {
  const ledger: Ledger = { provider: [], providerTrials: 0, model: [], defensive: [] };
  for (const pillar of table.visible) {
    if (scope !== "overall" && scope !== pillar) continue;
    for (const entry of table.pillars[pillar].evals) {
      const task: LedgerTask = { id: entry.id, trials: [], reasons: [] };
      for (const trial of entry.cells[key].trials) {
        const refusal = trialRefusal(trial);
        if (!refusal) continue;
        const quote = refusalDetail(refusal);
        if (refusal.kind === "defensive") ledger.defensive.push({ id: entry.id, trial, quote });
        else if (refusal.source === "model") ledger.model.push({ id: entry.id, trial, quote });
        else {
          task.trials.push(trial.trial);
          if (quote && !task.reasons.includes(quote)) task.reasons.push(quote);
        }
      }
      if (task.trials.length) { ledger.provider.push(task); ledger.providerTrials += task.trials.length; }
    }
  }
  return ledger;
}

// ADR 0048's opt-in view, previewed: the same averages with refused trials left out.
// Task scores average the remaining trials, pillars average tasks, and Overall weights pillars by task count up to the cap.
export function withoutRefused(table: Table, key: string, scope: Pillar | "overall"): { score: number | null; trials: number } {
  let remaining = 0;
  const parts: { score: number; tasks: number }[] = [];
  for (const pillar of table.visible) {
    if (scope !== "overall" && scope !== pillar) continue;
    const applicable = table.pillars[pillar].evals.filter((entry) => entry.cells[key].state !== "na");
    const tasks: number[] = [];
    for (const entry of applicable) {
      const kept = entry.cells[key].trials.filter((trial) => trial.score.value !== null && trialRefusal(trial)?.kind !== "refused");
      remaining += kept.length;
      if (kept.length) tasks.push(kept.reduce((sum, trial) => sum + (trial.score.value ?? 0), 0) / kept.length);
    }
    if (tasks.length) parts.push({ score: tasks.reduce((sum, value) => sum + value, 0) / tasks.length, tasks: applicable.length });
  }
  const weight = parts.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap), 0);
  return { score: weight ? parts.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap) * part.score, 0) / weight : null, trials: remaining };
}

// Variant B shows its key only where some mark appears.
export function tableHasMarks(table: Table): boolean {
  return Object.values(table.summaries).some((summary) => summary.refused || summary.defensive || summary.missing)
    || table.visible.some((pillar) => table.pillars[pillar].evals.some((entry) =>
      Object.values(entry.cells).some((cell) => cell.trials.some((trial) => trial.score.value !== null && (trial.rerouted_to?.length ?? 0) > 0))));
}
