import { agentKey, knownTotal, pillars, weightedOverall, type Agent, type BoardData, type Pillar, type Topic } from "./board";
import { scopeRefusalSplit, type RefusalSplit } from "./refusals";
import { rerouteLines, reroutedScope } from "./reroutes";

// Each model's totals on each pillar: all that the leaderboard shows, and Compare until a reader asks for shared tasks.
// Their size grows with the models and not with the tasks, so the static pages carry them inline.

// One model on one pillar, or on several added up. The split counts refused and defensive trials.
export interface Standing extends RefusalSplit {
  score: number | null;
  cost: number | null;
  tokens: number | null;
  subscription: boolean;
  scored: number;
  errors: number;
  missing: number;
  reroutedTrials: number;
  reroutedTasks: number;
}
export interface Standings {
  agents: Agent[];
  // `tasks` counts the pillar's tasks in the standings' mode. `models` follows the order of `agents`, and so does `baseline`,
  // each row's Model only Knowledge score.
  pillars: Record<Pillar, { tasks: number; models: Standing[] }>;
  baseline: (number | null)[];
}

// What a static page carries inline. The rest of the board comes from the file at `matrix` (src/payload.ts).
export interface BoardShell extends Pick<BoardData, "demo" | "counts"> {
  standings: Standings;
  // The Model only rows. The leaderboard has none, but a drawer link can name one.
  bareAgents: Agent[];
  // Each task's topic by pillar, for the task matrix's filters.
  topics: Record<Pillar, Topic[]>;
  matrix: string;
}

const byPillar = <T>(value: (pillar: Pillar) => T) => Object.fromEntries(pillars.map((pillar) => [pillar, value(pillar)])) as Record<Pillar, T>;

export function boardStandings(data: BoardData, mode: "agent" | "skills" = "agent"): Standings {
  const table = data.tables[mode], keys = table.agents.map(agentKey);
  return {
    agents: table.agents,
    pillars: byPillar((pillar) => {
      const { evals, cells } = table.pillars[pillar];
      return {
        tasks: evals.filter((entry) => data.evaluations[entry.id].modes.includes(mode)).length,
        models: keys.map((key): Standing => {
          const { score, cost, tokens, total, errors, missing } = cells[key], rerouted = reroutedScope(table, key, pillar);
          return {
            score, cost, tokens, subscription: evals.some((entry) => entry.cells[key].trials.some((trial) => trial.paid_by === "plan")),
            scored: total, errors, missing, ...scopeRefusalSplit(table, key, pillar), reroutedTrials: rerouted.trials, reroutedTasks: rerouted.tasks,
          };
        }),
      };
    }),
    baseline: keys.map((key) => data.modelOnlyKnowledge.cells[key].score),
  };
}

export const boardShell = (data: BoardData): Omit<BoardShell, "matrix"> => ({
  demo: data.demo, counts: data.counts, standings: boardStandings(data), bareAgents: data.tables["model-only"].agents,
  topics: byPillar((pillar) => data.tables.agent.pillars[pillar].evals.map((entry) => data.evaluations[entry.id].topic)),
});

// One model's Overall across some pillars.
export function overallStanding({ pillars: rows }: Standings, index: number, active: readonly Pillar[]): Standing {
  const parts = active.map((pillar) => rows[pillar].models[index]);
  const sum = (key: "scored" | "errors" | "missing" | "provider" | "model" | "defensive" | "reroutedTrials" | "reroutedTasks") =>
    parts.reduce((total, part) => total + part[key], 0);
  return {
    score: weightedOverall(active.map((pillar) => ({ score: rows[pillar].models[index].score, tasks: rows[pillar].tasks }))),
    cost: knownTotal(parts.map((part) => part.cost)), tokens: knownTotal(parts.map((part) => part.tokens)),
    subscription: parts.some((part) => part.subscription),
    scored: sum("scored"), errors: sum("errors"), missing: sum("missing"),
    provider: sum("provider"), model: sum("model"), defensive: sum("defensive"),
    reroutedTrials: sum("reroutedTrials"), reroutedTasks: sum("reroutedTasks"),
  };
}

export const standingRerouteLines = ({ pillars: rows }: Standings, standing: Standing, scope: Pillar | "overall", active: readonly Pillar[]) =>
  rerouteLines({ trials: standing.reroutedTrials, tasks: standing.reroutedTasks,
    total: (scope === "overall" ? active : [scope]).reduce((sum, pillar) => sum + rows[pillar].tasks, 0) }, scope);
