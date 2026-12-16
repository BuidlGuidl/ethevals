import type { Trial } from "./board";

type RefusalTrial = Pick<Trial, "score" | "no_answer" | "manualRefusal">;

function stoppedByRefusal({ score, no_answer }: RefusalTrial): boolean {
  return score.value !== null && score.stop?.kind === "entry" && score.stop.name === "no_answer"
    && no_answer?.at(-1)?.kind === "refused";
}

export function trialRefusal(trial: RefusalTrial) {
  if (trial.score.value === null) return;
  if (trial.manualRefusal) return trial.manualRefusal;
  if (stoppedByRefusal(trial)) return { kind: "safety" } as const;
}

export const isRefusedTrial = (trial: RefusalTrial) => !!trialRefusal(trial);

// The provider can refuse the first try even if the retry produces a defensive review.
export function retryRefusals(trial: RefusalTrial): number {
  if (trial.score.value === null || stoppedByRefusal(trial)) return 0;
  return (trial.no_answer ?? []).filter((entry) => entry.kind === "refused").length;
}

export const refusalLines = (count: number) => count
  ? [`${count} refused ${count === 1 ? "trial" : "trials"} (counted in the score)`] : undefined;

export const sentences = (lines: string[]) => lines.map((line) => `${line}.`).join(" ");
