import { agentKey, modes, type BoardData, type EvalCell, type Mode, type PillarRow, type Trial, type TrialDetail } from "./board";

// The static export splits the board in two. The page carries everything the leaderboard, matrix, Compare, and their
// tooltips and marks read. Each task's instruction and its trials' details (checks, issues, limits, refusal reasons and
// quotes, trajectory links) go to /data/tasks/<id>.<hash>.json, which the drawer fetches when it opens that task.
// X skips link previews for pages over 2 MB, and the full board is several times that.
// This file holds what the browser needs. src/split.ts splits the board at build time.

// A trial's details, with its whole refusal record. The page keeps a refusal's kind, source, classifier, stop_reason,
// and quote_verified, and its reason and quote move to the task's file.
export type StoredTrialDetail = TrialDetail & Pick<Trial, "refusal">;
export interface TaskDetail {
  instruction: string;
  // Trial details by table mode, then the agentKey of the row that ran it, then the trial number.
  trials: Partial<Record<Mode, Record<string, Record<string, StoredTrialDetail>>>>;
}

// The hash names the file by its content, so a page from one build never reads another build's details.
export const taskDetailPath = (id: string, hash: string) => `/data/tasks/${encodeURIComponent(id)}.${hash}.json`;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const isString = (value: unknown): value is string => typeof value === "string";
const orNull = (test: (value: unknown) => boolean) => (value: unknown) => value === null || test(value);
const optional = (value: unknown, test: (value: unknown) => boolean) => value === undefined || test(value);
const valuesAre = (value: unknown, test: (value: unknown) => boolean) => isPlainObject(value) && Object.values(value).every(test);

const isCheck = (value: unknown) => isPlainObject(value) && typeof value.passed === "boolean" && optional(value.reason, isString);
const isLimit = orNull((value) => isPlainObject(value) && isString(value.type) && typeof value.limit === "number"
  && orNull(isString)(value.reason));
const isNoAnswer = (value: unknown) => Array.isArray(value) && value.every((entry) => isPlainObject(entry)
  && (entry.kind === "refused" || entry.kind === "empty") && orNull(isString)(entry.stop_reason));
// The same shapes as refusalSchema in rows.ts, without bringing zod into the page.
const isText = (value: unknown) => isString(value) && value.length > 0;
const isModelLabel = (value: Record<string, unknown>) => isText(value.classifier) && optional(value.reason, isText)
  && optional(value.quote, isText) && optional(value.quote_verified, (verified) => verified === false);
const isRefusal = (value: unknown) => isPlainObject(value) && (value.kind === "defensive" ? isModelLabel(value)
  : value.kind === "refused" && (value.source === "provider" ? isText(value.stop_reason)
    : value.source === "model" && isModelLabel(value)));
const isTrialDetail = (value: unknown) => isPlainObject(value) && valuesAre(value.checks, isCheck) && isString(value.issue)
  && orNull(isString)(value.trajectoryUrl) && optional(value.error_kind, orNull(isString)) && optional(value.limit, isLimit)
  && optional(value.no_answer, isNoAnswer) && optional(value.cost_source, isString) && optional(value.refusal, isRefusal);

// What the drawer checks, down to each trial, before it trusts a fetched file.
export const isTaskDetail = (value: unknown): value is TaskDetail => isPlainObject(value) && isString(value.instruction)
  && valuesAre(value.trials, (byAgent) => valuesAre(byAgent, (byTrial) => valuesAre(byTrial, isTrialDetail)));

// A Model only Knowledge baseline cell sits under the harness row's key, and its trials under the bare row's key.
export const bareKey = (key: string) => {
  const [model, , effort] = JSON.parse(key) as [string, string | null, string | null];
  return agentKey({ model, harness: null, effort });
};

// The Model only table's Knowledge cells by task, where the baseline finds each harness row's bare cell.
export const bareKnowledge = (data: BoardData) =>
  new Map(data.tables["model-only"].pillars.knowledge.evals.map((entry) => [entry.id, entry.cells]));

// The page board with its Knowledge baseline whole again. A board built from rows comes back unchanged.
export function expandBoard(data: BoardData): BoardData {
  if (!data.lazyDetails) return data;
  const bare = bareKnowledge(data);
  const keys = data.tables.agent.agents.map(agentKey);
  return { ...data, modelOnlyKnowledge: { ...data.modelOnlyKnowledge, evals: data.modelOnlyKnowledge.evals.map((entry) => ({
    id: entry.id, cells: Object.fromEntries(keys.map((key) => [key, entry.cells[key] ?? bare.get(entry.id)![bareKey(key)]])),
  })) } };
}

// The board with one task's details put back, for the drawer that shows it. Null when the file lacks a trial the
// page lists, since then the page and the file disagree and the drawer would show a trial without its checks.
export function withTaskDetail(data: BoardData, id: string, detail: TaskDetail): BoardData | null {
  const evaluation = data.evaluations[id];
  if (!evaluation) return data;
  let complete = true;
  const merge = (mode: Mode, key: string, cell: EvalCell): EvalCell => ({ ...cell, trials: cell.trials.map((trial) => {
    const found = detail.trials[mode]?.[key]?.[trial.trial];
    if (!found) complete = false;
    return { ...trial, ...found };
  }) });
  const mergeRow = (row: PillarRow, mode: Mode, source = (key: string) => key): PillarRow => ({ ...row, evals: row.evals.map((entry) =>
    entry.id !== id ? entry : { id, cells: Object.fromEntries(Object.entries(entry.cells).map(([key, cell]) => [key, merge(mode, source(key), cell)])) }) });
  const tables = Object.fromEntries(modes.map((mode) => [mode, { ...data.tables[mode],
    pillars: { ...data.tables[mode].pillars, [evaluation.pillar]: mergeRow(data.tables[mode].pillars[evaluation.pillar], mode) } }])) as BoardData["tables"];
  const merged = {
    ...data, tables,
    modelOnlyKnowledge: evaluation.pillar === "knowledge" ? mergeRow(data.modelOnlyKnowledge, "model-only", bareKey) : data.modelOnlyKnowledge,
    evaluations: { ...data.evaluations, [id]: { ...evaluation, instruction: detail.instruction } },
  };
  return complete ? merged : null;
}
