import { type EvalCell, type Pillar, type Table, type Trial } from "./board";
import { modelLabel, names } from "./labels";

type RerouteTrial = Pick<Trial, "score" | "rerouted_to">;

// A trial where another model answered for the agent. It counts in the score
// like any other trial, because a user of the agent gets the same switch.
export function isReroutedTrial({ score, rerouted_to }: RerouteTrial): boolean {
  return score.value !== null && (rerouted_to?.length ?? 0) > 0;
}

export type RerouteScope = { trials: number; tasks: number; total: number };

export function reroutedScope(table: Table, key: string, scope: Pillar | "overall"): RerouteScope {
  let trials = 0, tasks = 0, total = 0;
  for (const pillar of table.visible) {
    if (scope !== "overall" && scope !== pillar) continue;
    for (const entry of table.pillars[pillar].evals) {
      const cell = entry.cells[key];
      if (cell.state === "na") continue;
      total += 1;
      const hits = cell.trials.filter(isReroutedTrial).length;
      if (hits) { trials += hits; tasks += 1; }
    }
  }
  return { trials, tasks, total };
}

export const reroutedCount = (table: Table, key: string, scope: Pillar | "overall") => reroutedScope(table, key, scope).trials;

const counted = "Rerouted trials are counted in the score";

// Short lines for a leaderboard or Compare tooltip: what it touched, then the rule. Undefined when none were rerouted.
export const boardRerouteLines = (table: Table, key: string, scope: Pillar | "overall") => rerouteLines(reroutedScope(table, key, scope), scope);

export function rerouteLines({ trials, tasks, total }: RerouteScope, scope: Pillar | "overall"): string[] | undefined {
  if (!trials) return undefined;
  const label = scope === "overall" ? "" : `${names[scope]} `;
  const had = tasks === 1 && trials > 1 ? `${trials} rerouted trials` : "a rerouted trial";
  return [`${tasks}/${total} ${label}${total === 1 ? "task" : "tasks"} had ${had}`, counted];
}

// "1/2 trials rerouted to another model", or undefined when no listed trial was rerouted.
export function taskRerouteScope(cell: Pick<EvalCell, "trials">): string | undefined {
  const count = cell.trials.filter(isReroutedTrial).length, total = cell.trials.length;
  return count ? `${count}/${total} ${total === 1 ? "trial" : "trials"} rerouted to another model` : undefined;
}

export function taskRerouteLines(cell: Pick<EvalCell, "trials">): string[] | undefined {
  const scope = taskRerouteScope(cell);
  return scope ? [scope, counted] : undefined;
}

const models = (trial: RerouteTrial) => isReroutedTrial(trial)
  ? [...new Set((trial.rerouted_to ?? []).map(modelLabel))].join(", ") : undefined;

// The Trial view note, or undefined for a trial that is not flagged as rerouted.
export function trialRerouteSentence(trial: RerouteTrial): string | undefined {
  const to = models(trial);
  return to && `Rerouted mid-trial to ${to}.`;
}

// The tooltip beside a trial's number in the trials table and switcher.
export function trialRerouteShort(trial: RerouteTrial): string | undefined {
  const to = models(trial);
  return to && `Rerouted to ${to}.`;
}
