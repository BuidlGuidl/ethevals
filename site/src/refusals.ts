import type { EvalCell, Pillar, Table, Trial } from "./board";
import { isReroutedTrial } from "./reroutes";
import type { RowRefusal } from "./rows";

type RefusalTrial = Pick<Trial, "score" | "status" | "refusal">;

// The refusal label of a scored trial that did not pass (ADR 0048).
export function trialRefusal(trial: RefusalTrial): RowRefusal | undefined {
  if (trial.score.value === null || trial.status === "passed") return;
  return trial.refusal;
}

export const isRefusedTrial = (trial: RefusalTrial) => trialRefusal(trial)?.kind === "refused";
export const isDefensiveTrial = (trial: RefusalTrial) => trialRefusal(trial)?.kind === "defensive";

export function refusalLabel(refusal: RowRefusal): string {
  if (refusal.kind === "defensive") return "Defensive";
  return refusal.source === "provider" ? "Refused (provider)" : "Refused (model)";
}

// The provider's stop reason, or the agent's own words when the runner found them in its messages.
export function refusalDetail(refusal: RowRefusal): string | undefined {
  if (refusal.kind === "refused" && refusal.source === "provider") return refusal.stop_reason;
  if (refusal.quote_verified === false) return undefined;
  return refusal.quote || undefined;
}

export type RefusalSplit = { provider: number; model: number; defensive: number };

export function cellRefusalSplit(cell: Pick<EvalCell, "trials">): RefusalSplit {
  const split = { provider: 0, model: 0, defensive: 0 };
  for (const trial of cell.trials) {
    const refusal = trialRefusal(trial);
    if (refusal?.kind === "defensive") split.defensive += 1;
    else if (refusal) split[refusal.source] += 1;
  }
  return split;
}

// The same scope a leaderboard score covers: every visible pillar, or one.
export function scopeRefusalSplit(table: Table, key: string, scope: Pillar | "overall"): RefusalSplit {
  const split = { provider: 0, model: 0, defensive: 0 };
  for (const pillar of table.visible) {
    if (scope !== "overall" && scope !== pillar) continue;
    for (const entry of table.pillars[pillar].evals) {
      const cell = cellRefusalSplit(entry.cells[key]);
      split.provider += cell.provider; split.model += cell.model; split.defensive += cell.defensive;
    }
  }
  return split;
}

// Tooltip bullets for refused trials by source. `ratioTotal` is set where the score shows refused out of scored trials.
export function refusalBullets(split: RefusalSplit, ratioTotal?: number): string[] | undefined {
  const of = ratioTotal === undefined ? "" : ` of ${ratioTotal}`;
  const lines = [...split.provider ? [`${split.provider}${of} refused (provider)`] : [],
    ...split.model ? [`${split.model}${of} refused (model)`] : []];
  return lines.length ? lines : undefined;
}

export const defensiveBullets = (split: RefusalSplit) => split.defensive ? [`${split.defensive} defensive`] : undefined;

// Whether any score on this table carries a mark the Legend explains.
export const tableHasMarks = (table: Table) =>
  Object.values(table.summaries).some((summary) => summary.refused || summary.defensive || summary.missing)
  || table.visible.some((pillar) => table.pillars[pillar].evals.some((entry) => Object.values(entry.cells).some((cell) => cell.trials.some(isReroutedTrial))));

export const sentences = (lines: string[]) => lines.map((line) => `${line}.`).join(" ");
