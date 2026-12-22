import { agentKey, modes, pillars, type BoardData, type EvalCell, type Mode, type PillarRow, type Table, type Trial, type TrialDetail } from "./board";

// The static export splits the board in two. The page carries everything the leaderboard, matrix, Compare, and their
// tooltips and marks read. Each task's instruction and its trials' details (checks, issues, limits, refusal reasons and
// quotes, trajectory links) go to /data/tasks/<id>.json, which the drawer fetches when it opens that task.
// X skips link previews for pages over 2 MB, and the full board is several times that.

// A trial's details, with its whole refusal record. The page keeps only the refusal's kind and source.
export type StoredTrialDetail = TrialDetail & Pick<Trial, "refusal">;
export interface TaskDetail {
  instruction: string;
  // Trial details by table mode, then the agentKey of the row that ran it, then the trial number.
  trials: Partial<Record<Mode, Record<string, Record<string, StoredTrialDetail>>>>;
}

export const taskDetailPath = (id: string) => `/data/tasks/${encodeURIComponent(id)}.json`;

const detailKeys = ["checks", "error_kind", "limit", "no_answer", "cost_source", "issue", "trajectoryUrl"] as const satisfies readonly (keyof TrialDetail)[];

function pageTrial(trial: Trial): Trial {
  const page = { ...trial };
  for (const key of detailKeys) delete page[key];
  if (trial.refusal) {
    const refusal = { ...trial.refusal };
    if (refusal.kind === "defensive" || refusal.source === "model") { delete refusal.reason; delete refusal.quote; }
    page.refusal = refusal;
  }
  return page;
}

const trialDetail = (trial: Trial): StoredTrialDetail => ({
  ...Object.fromEntries(detailKeys.filter((key) => trial[key] !== undefined).map((key) => [key, trial[key]])) as TrialDetail,
  ...(trial.refusal && { refusal: trial.refusal }),
});

// A Model only Knowledge baseline cell sits under the harness row's key, and its trials under the bare row's key.
const bareKey = (key: string) => {
  const [model, , effort] = JSON.parse(key) as [string, string | null, string | null];
  return agentKey({ model, harness: null, effort });
};

// An Agent + Skills table without trials costs page weight for nothing.
const emptyTable = (table: Table): Table => ({
  visible: table.visible, agents: [], summaries: {},
  pillars: Object.fromEntries(pillars.map((pillar): [string, PillarRow] => [pillar, { evals: [], cells: {} }])) as Table["pillars"],
});
const hasTrials = (table: Table) => pillars.some((pillar) =>
  table.pillars[pillar].evals.some((entry) => Object.values(entry.cells).some((cell) => cell.trials.length)));

export function splitBoard(data: BoardData): { page: BoardData; details: Record<string, TaskDetail> } {
  const details: Record<string, TaskDetail> = Object.fromEntries(Object.values(data.evaluations)
    .map((evaluation) => [evaluation.id, { instruction: evaluation.instruction, trials: {} }]));
  const slimRow = (row: PillarRow): PillarRow => ({ ...row, evals: row.evals.map((entry) => ({
    id: entry.id, cells: Object.fromEntries(Object.entries(entry.cells).map(([key, cell]) => [key, { ...cell, trials: cell.trials.map(pageTrial) }])),
  })) });
  const tables = {} as BoardData["tables"];
  for (const mode of modes) {
    const table = data.tables[mode];
    for (const pillar of pillars) for (const entry of table.pillars[pillar].evals) {
      for (const [key, cell] of Object.entries(entry.cells)) {
        if (!cell.trials.length) continue;
        const byAgent = details[entry.id].trials[mode] ??= {};
        byAgent[key] = Object.fromEntries(cell.trials.map((trial) => [trial.trial, trialDetail(trial)]));
      }
    }
    tables[mode] = mode === "skills" && !hasTrials(table) ? emptyTable(table)
      : { ...table, pillars: Object.fromEntries(pillars.map((pillar) => [pillar, slimRow(table.pillars[pillar])])) as Table["pillars"] };
  }
  // The baseline repeats the Model only table's Knowledge cells under each harness row. The page sends those once,
  // in the Model only table, and expandBoard puts them back. Rows without Model only trials keep their own cells.
  const bare = new Map(data.tables["model-only"].pillars.knowledge.evals.map((entry) => [entry.id, entry.cells]));
  const baseline = slimRow(data.modelOnlyKnowledge);
  baseline.evals = baseline.evals.map((entry, index) => ({ id: entry.id, cells: Object.fromEntries(Object.entries(entry.cells)
    .filter(([key]) => data.modelOnlyKnowledge.evals[index].cells[key] !== bare.get(entry.id)?.[bareKey(key)])) }));
  const page: BoardData = {
    ...data, lazyDetails: true, tables, modelOnlyKnowledge: baseline,
    evaluations: Object.fromEntries(Object.entries(data.evaluations).map(([id, evaluation]) => [id, { ...evaluation, instruction: "" }])),
  };
  return { page, details };
}

// The page board with its Knowledge baseline whole again. A board built from rows comes back unchanged.
export function expandBoard(data: BoardData): BoardData {
  if (!data.lazyDetails) return data;
  const bare = new Map(data.tables["model-only"].pillars.knowledge.evals.map((entry) => [entry.id, entry.cells]));
  const keys = data.tables.agent.agents.map(agentKey);
  return { ...data, modelOnlyKnowledge: { ...data.modelOnlyKnowledge, evals: data.modelOnlyKnowledge.evals.map((entry) => ({
    id: entry.id, cells: Object.fromEntries(keys.map((key) => [key, entry.cells[key] ?? bare.get(entry.id)![bareKey(key)]])),
  })) } };
}

// The board with one task's details put back, for the drawer that shows it.
export function withTaskDetail(data: BoardData, id: string, detail: TaskDetail): BoardData {
  const evaluation = data.evaluations[id];
  if (!evaluation) return data;
  const merge = (mode: Mode, key: string, cell: EvalCell): EvalCell => {
    const found = detail.trials[mode]?.[key];
    return found ? { ...cell, trials: cell.trials.map((trial) => ({ ...trial, ...found[trial.trial] })) } : cell;
  };
  const mergeRow = (row: PillarRow, mode: Mode, source = (key: string) => key): PillarRow => ({ ...row, evals: row.evals.map((entry) =>
    entry.id !== id ? entry : { id, cells: Object.fromEntries(Object.entries(entry.cells).map(([key, cell]) => [key, merge(mode, source(key), cell)])) }) });
  const tables = Object.fromEntries(modes.map((mode) => [mode, { ...data.tables[mode],
    pillars: { ...data.tables[mode].pillars, [evaluation.pillar]: mergeRow(data.tables[mode].pillars[evaluation.pillar], mode) } }])) as BoardData["tables"];
  return {
    ...data, tables,
    modelOnlyKnowledge: evaluation.pillar === "knowledge" ? mergeRow(data.modelOnlyKnowledge, "model-only", bareKey) : data.modelOnlyKnowledge,
    evaluations: { ...data.evaluations, [id]: { ...evaluation, instruction: detail.instruction } },
  };
}
