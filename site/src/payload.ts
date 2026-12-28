import { agentKey, assembleBoard, modes, pillars, stacks, topics, type Agent, type BoardData, type DisplayEval, type EvalCell, type Mode, type PillarRow, type Trial, type TrialDetail } from "./board";
import type { RowRefusal } from "./rows";
import { checkKinds, type TrialScore } from "./scoring";
import { comparesModes } from "./selection";

// The static export splits the board in three, so a page stays small however many tasks and models there are. X skips
// link previews for pages over 2 MB, and the full board is several times that.
// 1. The page carries each model's totals (src/standings.ts): the leaderboard, and most of Compare.
// 2. /data/matrix.<hash>.json holds every task with its instruction, and every trial's score, labels, and spend. The page
//    preloads it, and the task matrix, the drawer, and Compare's shared tasks wait for it.
// 3. /data/trials/<task>.<row>.<hash>.json holds one model's trial details on one task: checks, issues, limits, refusal
//    reasons and quotes, and trajectory links. The drawer fetches it when it opens that task for that model.
// Each hash names its file by its content, so a page from one build never reads another build's files.
// Reading a file checks each value and copies only the fields named here, so nothing else in it reaches the board.
// This file holds what the browser needs. src/split.ts writes the files at build time.

// The skills page's files have the same format in a folder of their own, so the board's files stay as they are.
export const boardFolder = "/data", skillsFolder = "/data/skills";
export const matrixPath = (hash: string, folder = boardFolder) => `${folder}/matrix.${hash}.json`;
export const trialDetailPath = (id: string, row: number, hash: string, folder = boardFolder) =>
  `${folder}/trials/${encodeURIComponent(id)}.${row}.${hash}.json`;

export const statuses = ["passed", "failed", "error"] as const;
export const payers = ["plan", "api_key", "free"] as const;

// One trial: its number, its status and payer as indexes into the lists above, seconds, cost, tokens, score, and checks
// passed and counted. The last entry holds what most trials lack.
export type PackedTrial = [trial: number, status: number, payer: number, seconds: number | null, cost: number | null, tokens: number | null,
  value: number | null, passed: number, total: number, extra?: PackedExtra];
export type PackedExtra = Pick<Trial, "refusal" | "rerouted_to"> & { stop?: NonNullable<Extract<TrialScore, { value: number }>["stop"]> };
// One model on one task: the hash of its trial details file, then its trials.
export type PackedCell = [hash: string, ...trials: PackedTrial[]];
export interface MatrixFile {
  demo: boolean;
  attempts: number;
  // The rows with a harness, and the Model only rows, in table order. A cell's place in its list names its row.
  agents: Agent[];
  bareAgents: Agent[];
  tasks: (DisplayEval & { cells: Partial<Record<Mode, (PackedCell | null)[]>> })[];
}

// A trial's details, with its whole refusal record. The matrix file keeps a refusal's kind, source, classifier,
// stop_reason, and quote_verified, and leaves its reason and quote to this file.
export type StoredTrialDetail = TrialDetail & Pick<Trial, "refusal">;
export interface TaskDetail {
  // Trial details by mode, then trial number. A Knowledge task in the Agent mode has its Model only baseline's trials too.
  trials: Partial<Record<Mode, Record<string, StoredTrialDetail>>>;
}

export const detailKeys = ["checks", "error_kind", "limit", "no_answer", "cost_source", "issue", "trajectoryUrl"] as const satisfies readonly (keyof TrialDetail)[];
const taskKeys = ["id", "title", "pillar", "answer", "topic", "stack", "description", "instruction", "modes", "checks"] as const satisfies readonly (keyof DisplayEval)[];

// Far above any real count. A count sizes a list in the drawer, so a damaged one must not get there.
const mostTrials = 100, mostChecks = 100;

// A copy with only the named fields, leaving out the ones the object lacks.
export const pick = <T extends object, K extends keyof T>(value: T, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]])) as Pick<T, K>;
const mapValues = <T, R>(value: Record<string, T>, change: (item: T) => R): Record<string, R> =>
  Object.fromEntries(Object.entries(value).map(([key, item]) => [key, change(item)]));

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const isString = (value: unknown): value is string => typeof value === "string";
const orNull = (test: (value: unknown) => boolean) => (value: unknown) => value === null || test(value);
const optional = (value: unknown, test: (value: unknown) => boolean) => value === undefined || test(value);
const valuesAre = (value: unknown, test: (value: unknown) => boolean) => isPlainObject(value) && Object.values(value).every(test);
const listOf = (value: unknown, test: (value: unknown) => boolean) => Array.isArray(value) && value.every(test);
const oneOf = (values: readonly unknown[]) => (value: unknown) => values.includes(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isMeasure = (value: unknown) => typeof value === "number" && value >= 0;
const isText = (value: unknown) => isString(value) && value.length > 0;

const isCheck = (value: unknown) => isPlainObject(value) && typeof value.passed === "boolean" && optional(value.reason, isString);
const isLimit = orNull((value) => isPlainObject(value) && isString(value.type) && typeof value.limit === "number"
  && orNull(isString)(value.reason));
const isNoAnswer = (value: unknown) => listOf(value, (entry) => isPlainObject(entry)
  && (entry.kind === "refused" || entry.kind === "empty") && orNull(isString)(entry.stop_reason));
// The same shapes as refusalSchema in rows.ts, without bringing zod into the page.
const isModelLabel = (value: Record<string, unknown>) => isText(value.classifier) && optional(value.reason, isText)
  && optional(value.quote, isText) && optional(value.quote_verified, (verified) => verified === false);
const isRefusal = (value: unknown) => isPlainObject(value) && (value.kind === "defensive" ? isModelLabel(value)
  : value.kind === "refused" && (value.source === "provider" ? isText(value.stop_reason)
    : value.source === "model" && isModelLabel(value)));
const labelKeys = ["classifier", "reason", "quote", "quote_verified"] as const;
const copyRefusal = (refusal: RowRefusal): RowRefusal => refusal.kind === "defensive" ? pick(refusal, ["kind", ...labelKeys])
  : refusal.source === "provider" ? pick(refusal, ["kind", "source", "stop_reason"]) : pick(refusal, ["kind", "source", ...labelKeys]);
const isTrialDetail = (value: unknown) => isPlainObject(value) && valuesAre(value.checks, isCheck) && isString(value.issue)
  && orNull(isString)(value.trajectoryUrl) && optional(value.error_kind, orNull(isString)) && optional(value.limit, isLimit)
  && optional(value.no_answer, isNoAnswer) && optional(value.cost_source, isString) && optional(value.refusal, isRefusal);

const isTaskDetail = (value: unknown): value is TaskDetail => isPlainObject(value) && isPlainObject(value.trials)
  && Object.keys(value.trials).every(oneOf(modes)) && valuesAre(value.trials, (byTrial) => valuesAre(byTrial, isTrialDetail));

function copyTrialDetail(trial: StoredTrialDetail): StoredTrialDetail {
  const { checks, limit, no_answer, refusal } = trial;
  return { ...pick(trial, detailKeys), checks: mapValues(checks, (check) => pick(check, ["passed", "reason"])),
    ...(limit && { limit: pick(limit, ["type", "limit", "reason"]) }),
    ...(no_answer && { no_answer: no_answer.map((entry) => pick(entry, ["kind", "stop_reason"])) }),
    ...(refusal && { refusal: copyRefusal(refusal) }) };
}
// The trial details in a file, checked down to each trial before the drawer trusts them. Null when it is anything else.
export const readTaskDetail = (file: unknown): TaskDetail | null => isTaskDetail(file)
  ? { trials: mapValues(file.trials as Record<string, Record<string, StoredTrialDetail>>, (byTrial) => mapValues(byTrial, copyTrialDetail)) } : null;

const isAgent = (bare: boolean) => (value: unknown) => isPlainObject(value) && isText(value.model)
  && (bare ? value.harness === null : isText(value.harness)) && orNull(isString)(value.effort);
const isStop = (value: unknown) => isPlainObject(value) && (value.kind === "refused" || (value.kind === "entry" && isText(value.name))
  || (value.kind === "gate" && isText(value.name) && isCount(value.more)));
const isExtra = (value: unknown) => isPlainObject(value) && optional(value.stop, isStop) && optional(value.refusal, isRefusal)
  && optional(value.rerouted_to, (models) => listOf(models, isText));
function isPackedTrial(value: unknown): value is PackedTrial {
  if (!Array.isArray(value) || value.length < 9 || value.length > 10) return false;
  const [trial, status, payer, seconds, cost, tokens, score, passed, total, extra] = value as unknown[];
  return isCount(trial) && trial > 0 && trial <= mostTrials && isCount(status) && status < statuses.length && isCount(payer) && payer < payers.length
    && orNull(isMeasure)(seconds) && orNull(isMeasure)(cost) && orNull(isCount)(tokens) && (cost === null) === (tokens === null)
    && (statuses[status] === "error" ? score === null : isMeasure(score) && (score as number) <= 1)
    && isCount(passed) && isCount(total) && passed <= total && total <= mostChecks && optional(extra, isExtra);
}
// `attempts` is the job's planned trials per task. The loader leaves out any trial past it, and zero means no plan.
const isPackedCell = (attempts: number) => (value: unknown) => Array.isArray(value) && isString(value[0]) && /^[0-9a-f]{10}$/.test(value[0])
  && value.slice(1).every((trial, index, trials) => isPackedTrial(trial) && (!attempts || trial[0] <= attempts) && (index === 0 || trials[index - 1][0] < trial[0]));

function isPackedTask(value: unknown, rows: Record<Mode, number>, attempts: number) {
  if (!isPlainObject(value)) return false;
  const { modes: declared, cells } = value;
  return isText(value.id) && isText(value.title) && oneOf(pillars)(value.pillar) && typeof value.answer === "boolean"
    && oneOf(topics)(value.topic) && orNull((list) => listOf(list, oneOf(stacks)))(value.stack) && isText(value.description)
    && isText(value.instruction) && listOf(declared, oneOf(modes)) && optional(value.checks, (tags) => valuesAre(tags, oneOf(checkKinds)))
    && isPlainObject(cells) && Object.entries(cells).every(([mode, list]) => (declared as string[]).includes(mode)
      && Array.isArray(list) && list.length === rows[mode as Mode] && list.every(orNull(isPackedCell(attempts))));
}
function isMatrixFile(value: unknown): value is MatrixFile {
  if (!isPlainObject(value) || !Array.isArray(value.agents) || !Array.isArray(value.bareAgents) || !Array.isArray(value.tasks)) return false;
  const { attempts, agents, bareAgents, tasks } = value;
  const rows = { agent: agents.length, skills: agents.length, "model-only": bareAgents.length };
  return typeof value.demo === "boolean" && isCount(attempts) && attempts <= mostTrials && agents.every(isAgent(false)) && bareAgents.every(isAgent(true))
    && tasks.every((task) => isPackedTask(task, rows, attempts)) && new Set(tasks.map((task) => task.id)).size === tasks.length
    && new Set([...agents, ...bareAgents].map(agentKey)).size === agents.length + bareAgents.length;
}

const copyStop = (stop: NonNullable<PackedExtra["stop"]>) => stop.kind === "gate" ? pick(stop, ["kind", "name", "more"])
  : stop.kind === "entry" ? pick(stop, ["kind", "name"]) : pick(stop, ["kind"]);
function unpackTrial([trial, status, payer, seconds, cost, tokens, value, passed, total, extra]: PackedTrial): Trial {
  const { stop, refusal, rerouted_to } = extra ?? {};
  return { trial, status: statuses[status], paid_by: payers[payer], total_seconds: seconds, cost, tokens,
    ...(refusal && { refusal: copyRefusal(refusal) }), ...(rerouted_to && { rerouted_to }),
    score: value === null ? { value } : { value, passed, total, stop: stop ? copyStop(stop) : null } };
}

// The board in a matrix file, without its trial details. Null when the file is anything else.
export function readMatrix(file: unknown, folder = boardFolder): BoardData | null {
  if (!isMatrixFile(file)) return null;
  const { demo, attempts, tasks } = file;
  const [agents, bareAgents] = [file.agents, file.bareAgents].map((rows) => rows.map((agent) => pick(agent, ["model", "harness", "effort"])));
  const rowOf = new Map([...agents, ...bareAgents].map((agent, index) => [agentKey(agent), index]));
  const cells = new Map(tasks.map((task) => [task.id, task.cells]));
  const packed = (id: string, mode: Mode, key: string) =>
    cells.get(id)?.[mode]?.[rowOf.get(key)! - (mode === "model-only" ? agents.length : 0)] ?? undefined;
  const board = assembleBoard({
    demo, attempts, agents, bareAgents,
    runs: tasks.flatMap((task) => Object.values(task.cells).flat()).reduce((sum, cell) => sum + (cell ? cell.length - 1 : 0), 0),
    evaluations: tasks.map((task): DisplayEval => pick(task, taskKeys)),
    trials: (id, mode, key) => ((packed(id, mode, key)?.slice(1) ?? []) as PackedTrial[]).map(unpackTrial),
  });
  for (const mode of modes) for (const pillar of pillars) for (const { id, cells: row } of board.tables[mode].pillars[pillar].evals) {
    for (const [key, cell] of Object.entries(row)) {
      const hash = packed(id, mode, key)?.[0];
      if (hash) cell.detailPath = trialDetailPath(id, rowOf.get(key)!, hash, folder);
    }
  }
  return board;
}

// Where the drawer is: a table, a task in it, and a model's row.
export type CellPlace = { mode: Mode; id: string; key: string };

export const cellAt = (data: BoardData, { mode, id, key }: CellPlace): EvalCell | undefined =>
  data.tables[mode].pillars[data.evaluations[id].pillar].evals.find((entry) => entry.id === id)?.cells[key];

// The board with one model's trial details on one task put back, for the drawer that shows them. Null when the file
// lacks a listed trial, since then the two files disagree and the drawer would show a trial without its checks.
export function withTaskDetail(data: BoardData, { mode, id, key }: CellPlace, detail: TaskDetail): BoardData | null {
  const evaluation = data.evaluations[id];
  let complete = true;
  const mergeRow = (row: PillarRow, from: Mode): PillarRow => ({ ...row, evals: row.evals.map((entry) => entry.id !== id ? entry
    : { id, cells: { ...entry.cells, [key]: { ...entry.cells[key], trials: entry.cells[key].trials.map((trial) => {
      const found = detail.trials[from]?.[trial.trial];
      if (!found) complete = false;
      return { ...trial, ...found };
    }) } } }) });
  const table = data.tables[mode];
  const merged = {
    ...data,
    tables: { ...data.tables, [mode]: { ...table, pillars: { ...table.pillars, [evaluation.pillar]: mergeRow(table.pillars[evaluation.pillar], mode) } } },
    modelOnlyKnowledge: comparesModes(mode, evaluation) ? mergeRow(data.modelOnlyKnowledge, "model-only") : data.modelOnlyKnowledge,
  };
  return complete ? merged : null;
}
