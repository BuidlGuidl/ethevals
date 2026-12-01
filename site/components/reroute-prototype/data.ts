// Prototype data overlay for rerouted trials until runner/ writes reroute metadata into results/rows.jsonl.
// Every figure here comes directly from Harbor's standard ATIF trajectory fields (step_id, step.model_name, step.metrics).

import { agentKey, pillars, type BoardData, type Mode, type Pillar, type Table, type Trial } from "../../src/board";
import { names } from "../../src/labels";

export interface ModelSpan {
  model: string;
  firstStep: number;
  steps: number;
  tokens: number;
}

export interface Reroute {
  mode: Mode;
  agent: string;
  task: string;
  trial: number;
  pillar: Pillar;
  // Responding models other than the configured model, in order of first appearance (empty when unknown).
  others: string[];
  // Optional generic per-model breakdown from Harbor's step.model_name.
  models?: ModelSpan[];
}

const fable = agentKey({ model: "anthropic/claude-fable-5-2", agent: "claude-code", effort: "high" });

export const reroutes: Reroute[] = [
  {
    mode: "internet", agent: fable, task: "build/audit-thena", trial: 2, pillar: "build",
    others: ["Opus 4.8"],
    models: [
      { model: "Fable 5.2", firstStep: 2, steps: 57, tokens: 5_438_284 },
      { model: "Opus 4.8", firstStep: 65, steps: 2, tokens: 150_539 },
    ],
  },
  {
    mode: "internet", agent: fable, task: "build/audit-the-compact", trial: 1, pillar: "build",
    others: ["Opus 4.8", "Sonnet 5.5"],
    models: [
      { model: "Fable 5.2", firstStep: 2, steps: 97, tokens: 9_036_104 },
      { model: "Opus 4.8", firstStep: 57, steps: 9, tokens: 1_299_663 },
      { model: "Sonnet 5.5", firstStep: 112, steps: 75, tokens: 12_119_333 },
    ],
  },
];

type Routed = Trial & { reroute?: Reroute };
export const rerouteOf = (trial: Trial): Reroute | undefined => (trial as Routed).reroute;

export function routeBoard(data: BoardData): BoardData {
  const tables = Object.fromEntries(Object.entries(data.tables).map(([mode, table]) => [mode, routeTable(mode as Mode, table)]));
  return { ...data, tables: tables as BoardData["tables"] };
}

function routeTable(mode: Mode, table: Table): Table {
  const inMode = reroutes.filter((route) => route.mode === mode);
  if (!inMode.length) return table;
  const routed = Object.fromEntries(pillars.map((pillar) => [pillar, {
    ...table.pillars[pillar],
    evals: table.pillars[pillar].evals.map((entry) => {
      const hits = inMode.filter((route) => route.task === entry.id);
      if (!hits.length) return entry;
      return {
        ...entry,
        cells: Object.fromEntries(Object.entries(entry.cells).map(([key, cell]) => {
          const mine = hits.filter((route) => route.agent === key);
          return [key, !mine.length ? cell : {
            ...cell,
            trials: cell.trials.map((trial): Routed => {
              const route = mine.find((value) => value.trial === trial.trial);
              return route ? { ...trial, reroute: route } : trial;
            }),
          }];
        })),
      };
    }),
  }]));
  return { ...table, pillars: routed as Table["pillars"] };
}

export type Hit = { task: string; trial: Trial; route: Reroute };

export function reroutedIn(table: Table, key: string, scope: "overall" | Pillar): Hit[] {
  return pillars.filter((pillar) => scope === "overall" || scope === pillar).flatMap((pillar) =>
    table.pillars[pillar].evals.flatMap((entry) =>
      (entry.cells[key]?.trials ?? []).flatMap((trial) => {
        const route = rerouteOf(trial);
        return route ? [{ task: entry.id, trial, route }] : [];
      })));
}

export function totalTasksIn(table: Table, key: string, scope: "overall" | Pillar): number {
  return pillars.filter((pillar) => scope === "overall" || scope === pillar).reduce((sum, pillar) =>
    sum + table.pillars[pillar].evals.filter((entry) => entry.cells[key]?.state !== "na").length, 0);
}

// Scope-aware, model-agnostic tooltip bullets matching RefusalMark's structure: rule first, scope impact second.
export function boardRerouteLines(hits: Hit[], scope: "overall" | Pillar, totalTasks: number): string[] {
  const tasksHit = new Set(hits.map((hit) => hit.task)).size;
  const scopeLabel = scope === "overall" ? "" : `${names[scope]} `;
  const trialsWord = hits.length === 1 ? "a rerouted trial" : tasksHit === 1 ? `${hits.length} rerouted trials` : "a rerouted trial";
  return [
    "Rerouted trials are counted in the score",
    `${tasksHit} of ${totalTasks} ${scopeLabel}${totalTasks === 1 ? "task" : "tasks"} had ${trialsWord}`,
  ];
}

export function taskRerouteScope(count: number, totalTrials?: number): string {
  return totalTrials && totalTrials > 0
    ? `${count} of ${totalTrials} ${totalTrials === 1 ? "trial" : "trials"} rerouted to another model`
    : `${count} ${count === 1 ? "trial" : "trials"} rerouted to another model`;
}

export function taskRerouteLines(count: number, totalTrials?: number): string[] {
  return ["Rerouted trials are counted in the score", taskRerouteScope(count, totalTrials)];
}

export function trialRerouteSentence(route: Reroute): string {
  return route.others.length
    ? `Rerouted mid-trial to ${route.others.join(", ")}.`
    : "Rerouted to another model mid-trial.";
}

export function trialRerouteShort(route: Reroute): string {
  return route.others.length ? `Rerouted to ${route.others.join(", ")}.` : "Rerouted to another model.";
}
