import { createHash } from "node:crypto";
import { modes, pillars, type BoardData, type PillarRow, type Table, type Trial, type TrialDetail } from "./board";
import { bareKey, bareKnowledge, type StoredTrialDetail, type TaskDetail } from "./payload";

// Splits the board at build time into the page and each task's file (src/payload.ts). Runs on the server only.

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

// An Agent + Skills table without trials costs page weight for nothing.
const emptyTable = (table: Table): Table => ({
  visible: table.visible, agents: [], summaries: {},
  pillars: Object.fromEntries(pillars.map((pillar): [string, PillarRow] => [pillar, { evals: [], cells: {} }])) as Table["pillars"],
});
const hasTrials = (table: Table) => pillars.some((pillar) =>
  table.pillars[pillar].evals.some((entry) => Object.values(entry.cells).some((cell) => cell.trials.length)));

// The text each task's file holds, and the hash that names it.
export const serializeDetail = (detail: TaskDetail) => JSON.stringify(detail);
const detailHash = (detail: TaskDetail) => createHash("sha256").update(serializeDetail(detail)).digest("hex").slice(0, 10);

export function splitBoard(data: BoardData): { page: BoardData; details: Record<string, TaskDetail> } {
  const details: Record<string, TaskDetail> = Object.fromEntries(Object.values(data.evaluations)
    .map((evaluation) => [evaluation.id, { trials: {} }]));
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
  const bare = bareKnowledge(data);
  const baseline = slimRow(data.modelOnlyKnowledge);
  baseline.evals = baseline.evals.map((entry, index) => ({ id: entry.id, cells: Object.fromEntries(Object.entries(entry.cells)
    .filter(([key]) => data.modelOnlyKnowledge.evals[index].cells[key] !== bare.get(entry.id)?.[bareKey(key)])) }));
  const page: BoardData = {
    ...data, lazyDetails: true, tables, modelOnlyKnowledge: baseline,
    evaluations: Object.fromEntries(Object.entries(data.evaluations)
      .map(([id, evaluation]) => [id, { ...evaluation, detailHash: detailHash(details[id]) }])),
  };
  return { page, details };
}

// Compare opens no drawer, so its page leaves the instructions out.
export const withoutInstructions = (page: BoardData): BoardData => ({ ...page, evaluations: Object.fromEntries(
  Object.entries(page.evaluations).map(([id, evaluation]) => [id, { ...evaluation, instruction: "" }])) });
