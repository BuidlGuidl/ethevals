import type { Trial } from "./board";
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

export function refusalReason(refusal: RowRefusal): string | undefined {
  return "reason" in refusal ? refusal.reason || undefined : undefined;
}

const plural = (count: number, word: string) => `${count} ${word} ${count === 1 ? "trial" : "trials"}`;

export function refusalLines(refused: number, defensive = 0): string[] | undefined {
  const lines = [...refused ? [plural(refused, "refused")] : [], ...defensive ? [plural(defensive, "defensive")] : []];
  return lines.length ? lines : undefined;
}

export const sentences = (lines: string[]) => lines.map((line) => `${line}.`).join(" ");
