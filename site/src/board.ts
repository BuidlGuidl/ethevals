import type { Row } from "./rows";
import { isDefensiveTrial, isRefusedTrial } from "./refusals";
import { scoreTrial, type CheckTags, type TrialScore } from "./scoring";
export type { Row } from "./rows";

// The pillars whose tasks run only with a harness. Knowledge runs with a harness and Model only: the board scores it
// with the harness and keeps each model's Model only score as the baseline for harness uplift (ADR 0055, ADR 0057).
export const agentPillars = ["build", "act", "security"] as const;
export type AgentPillar = (typeof agentPillars)[number];
// Every task has one of these pillars. Knowledge sits first and runs in both Agent and Model only modes.
export const pillars = ["knowledge", "build", "act", "security"] as const;
export type Pillar = (typeof pillars)[number];
export const modes = ["agent", "skills", "model-only"] as const;
export type Mode = (typeof modes)[number];
export const topics = ["swaps", "lending", "vaults", "tokens", "governance", "accounts-wallets", "signatures", "bridges",
  "solidity-evm", "privacy-attestation", "agents"] as const;
export type Topic = (typeof topics)[number];
export const stacks = ["contracts", "frontend", "backend", "scripts"] as const;
export type Stack = (typeof stacks)[number];

export interface Eval {
  id: string;
  hash: string;
  instruction_hash: string;
  environment_hash: string;
  checks_hash: string;
  // Old instruction hashes whose saved trials carry over to the current instruction.
  carried_instruction_hashes?: string[];
  // Old environment hashes whose saved trials carry over to the current environment.
  carried_environment_hashes?: string[];
  // The task checks the final reply with tests/answer.py, all or nothing, instead of tagging its checks.
  answer: boolean;
  checks?: CheckTags;
  title: string;
  pillar: Pillar;
  topic: Topic;
  stack?: Stack[] | null;
  description: string;
  instruction: string;
  modes: Mode[];
}
export type DisplayEval = Omit<Eval, "hash" | "instruction_hash" | "environment_hash" | "checks_hash"
  | "carried_instruction_hashes" | "carried_environment_hashes">;

// An agent is a harness driving a model at an effort. A Model only row has no harness.
export interface Agent {
  model: string;
  harness: string | null;
  effort: string | null;
}

// What only the drawer's trial view reads. The static site keeps these in a file for each task and model, which the
// drawer fetches (src/payload.ts). A board built from rows always has them.
export type TrialDetail = Pick<Row, "checks" | "error_kind" | "limit" | "no_answer" | "cost_source"> & {
  issue: string;
  trajectoryUrl: string | null;
};

export type Trial = Pick<Row, "trial" | "status" | "total_seconds" | "paid_by" | "rerouted_to" | "refusal"> & {
  // What the agent spent at API prices. The judge's cost is left out.
  cost: number | null;
  // The agent's input and output tokens, cached input included. Known even when the cost is not. The runner saves a
  // missing count as 0, so a 0 without a cost is unknown, and a 0 with one is a real zero.
  tokens: number | null;
  score: TrialScore;
} & Partial<TrialDetail>;

interface Counts {
  score: number | null;
  // Refused trials score 0%. Defensive trials keep their earned credit and are only marked.
  refused: number;
  defensive: number;
  passed: number;
  total: number;
  errors: number;
  // Planned trials without a score: errors and trials not run yet.
  missing: number;
  // What the trials cost, errors and refusals included. Null when no trial has a price.
  cost: number | null;
  // The agent's input and output tokens, cached input included. Covers trials without a price too. Null when no trial
  // has a count.
  tokens: number | null;
}
export interface EvalCell extends Counts {
  state: "score" | "na" | "pending";
  trials: Trial[];
  // On a board from the static site's files, the file with these trials' details.
  detailPath?: string;
}
export interface PillarCell extends Counts {
  state: "score" | "empty" | "pending";
  scoredEvals: number;
}
export type Cell = EvalCell | PillarCell;
export interface PillarRow {
  evals: { id: string; cells: Record<string, EvalCell> }[];
  cells: Record<string, PillarCell>;
}
export interface Table {
  visible: readonly Pillar[];
  agents: Agent[];
  pillars: Record<Pillar, PillarRow>;
  summaries: Record<string, AgentSummary>;
}
export interface AgentSummary extends Omit<Counts, "score"> {
  scores: Record<Pillar | "overall", number | null>;
  medianTokens: number | null;
  // A subscription paid for some trial, so its cost is what the API would have charged.
  subscription: boolean;
}
export interface BoardData {
  demo: boolean;
  evaluations: Record<string, DisplayEval>;
  // tables.agent shows all four pillars scored in each model's harness (Knowledge first).
  tables: Record<Mode, Table>;
  // Each row's Model only Knowledge baseline (keyed by model and effort), used for harness uplift and drawers.
  modelOnlyKnowledge: PillarRow;
  lifts: Record<string, Record<Pillar | "overall", number | null>>;
  counts: { evals: number; agents: number; runs: number };
  // The job's planned trials per task. Zero leaves planned trials uncounted.
  attempts: number;
}

function meanScore(scores: (number | null)[]): number | null {
  const scored = scores.filter((score): score is number => score !== null);
  return scored.length ? scored.reduce((sum, score) => sum + score, 0) / scored.length : null;
}

// Each pillar counts by its number of tasks, up to this cap (ADR 0035). At 25 tasks per pillar it is the plain average.
export const pillarTaskCap = 25;

// Overall from pillar scores. `tasks` counts the pillar's tasks in the view, the same for every model.
// Pillars without a score are skipped.
export function weightedOverall(parts: { score: number | null; tasks: number }[]): number | null {
  const scored = parts.filter((part): part is { score: number; tasks: number } => part.score !== null);
  const weight = scored.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap), 0);
  return weight ? scored.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap) * part.score, 0) / weight : null;
}

// Tasks in a pillar row that apply to the table's mode.
const pillarTasks = (row: PillarRow, key: string) => row.evals.filter((entry) => entry.cells[key].state !== "na").length;

function scoreSummary(cells: Counts[]): Counts {
  return {
    score: meanScore(cells.map((cell) => cell.score)),
    refused: cells.reduce((sum, cell) => sum + cell.refused, 0),
    defensive: cells.reduce((sum, cell) => sum + cell.defensive, 0),
    passed: cells.reduce((sum, cell) => sum + cell.passed, 0),
    total: cells.reduce((sum, cell) => sum + cell.total, 0),
    errors: cells.reduce((sum, cell) => sum + cell.errors, 0),
    missing: cells.reduce((sum, cell) => sum + cell.missing, 0),
    cost: knownTotal(cells.map((cell) => cell.cost)),
    tokens: knownTotal(cells.map((cell) => cell.tokens)),
  };
}

// Adds known costs or token counts. Null only when none is known.
export function knownTotal(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

export function emptyTrialLabel(cell: EvalCell): string {
  return cell.state === "na" ? "Not applicable" : cell.errors ? `${cell.errors} ${cell.errors === 1 ? "error" : "errors"}. No scored trials.` : "No trials yet";
}

export function skillLift(skills: number | null, agent: number | null): number | null {
  return skills === null || agent === null ? null : (skills - agent) * 100;
}

// Older links name the knowledge pillar concepts or questions.
export function canonicalPillar(value: unknown): Pillar | undefined {
  const mapped = value === "concepts" || value === "questions" ? "knowledge" : value;
  return pillars.find((pillar) => pillar === mapped);
}

export const visibleGroups = (mode: Mode): readonly Pillar[] => mode === "model-only" ? ["knowledge"] : pillars;

function median(values: (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : null;
}

export function agentKey(agent: Agent): string {
  return JSON.stringify([agent.model, agent.harness, agent.effort]);
}

function rowTrial(evaluation: Eval, row: Row): Trial {
  const score = scoreTrial(evaluation, row);
  const errored = score.value === null;
  return {
    trial: row.trial, status: row.status, score,
    checks: errored ? {} : row.checks, error_kind: errored ? null : row.error_kind,
    total_seconds: row.total_seconds,
    cost_source: row.cost_source,
    paid_by: row.paid_by,
    no_answer: errored ? undefined : row.no_answer,
    // Most trials were never rerouted, so they leave the key out of the page payload.
    ...(!errored && row.rerouted_to?.length ? { rerouted_to: row.rerouted_to } : {}),
    ...(!errored && row.status !== "passed" && row.refusal ? { refusal: row.refusal } : {}),
    limit: errored ? null : row.limit,
    cost: row.model_cost_usd, tokens: row.model_cost_usd === null && row.total_tokens === 0 ? null : row.total_tokens, issue: errored ? "" : (row.error_reason ?? (row.limit
      ? [...new Set(Object.values(row.checks).filter((check) => !check.passed).map((check) => check.reason))].join(" ")
      : "")),
    trajectoryUrl: row.trajectory_url,
  };
}

function evalCell(evaluation: Pick<Eval, "modes">, mode: Mode, trials: Trial[], attempts: number): EvalCell {
  const scored = trials.filter((trial) => trial.status !== "error");
  return {
    state: !evaluation.modes.includes(mode) ? "na" : scored.length ? "score" : "pending",
    score: meanScore(trials.map((trial) => trial.score.value)),
    refused: trials.filter(isRefusedTrial).length,
    defensive: trials.filter(isDefensiveTrial).length,
    passed: scored.filter((trial) => trial.status === "passed").length, total: scored.length, errors: trials.length - scored.length,
    missing: evaluation.modes.includes(mode) ? Math.max(0, attempts - scored.length) : 0,
    cost: knownTotal(trials.map((trial) => trial.cost)),
    tokens: knownTotal(trials.map((trial) => trial.tokens)),
    trials,
  };
}

function pillarRow(evals: PillarRow["evals"], agents: Agent[]): PillarRow {
  return { evals, cells: Object.fromEntries(agents.map((agent) => {
    const key = agentKey(agent);
    return [key, pillarCell(evals.map((entry) => entry.cells[key]))];
  })) };
}

function pillarCell(cells: EvalCell[]): PillarCell {
  const scored = cells.filter((cell) => cell.score !== null);
  return {
    state: !cells.some((cell) => cell.state !== "na") ? "empty" : scored.length ? "score" : "pending",
    ...scoreSummary(cells),
    scoredEvals: scored.length,
  };
}

function agentSummary({ pillars: rows, visible }: Table, key: string): AgentSummary {
  const summary = scoreSummary(visible.map((pillar) => rows[pillar].cells[key]));
  const trials = visible.flatMap((pillar) => rows[pillar].evals.flatMap((entry) => entry.cells[key].trials));
  const scored = trials.filter((trial) => trial.status !== "error");
  const overall = weightedOverall(visible.map((pillar) => ({ score: rows[pillar].cells[key].score, tasks: pillarTasks(rows[pillar], key) })));
  const scores: AgentSummary["scores"] = { overall, build: null, act: null, security: null, knowledge: null };
  for (const pillar of visible) scores[pillar] = rows[pillar].cells[key].score;
  return {
    scores, medianTokens: median(scored.map((trial) => trial.tokens)),
    refused: summary.refused, defensive: summary.defensive, passed: summary.passed, total: summary.total, errors: summary.errors, missing: summary.missing,
    cost: summary.cost, tokens: summary.tokens, subscription: trials.some((trial) => trial.paid_by === "plan"),
  };
}

// The loader supplies current, checked rows. Group each row and compute each cell once.
// `attempts` is the job's planned trials per task. Zero leaves planned trials uncounted.
export function buildBoard(evaluations: Eval[], rows: Row[], demo = false, attempts = 0): BoardData {
  const groups = new Map<string, Row[]>();
  const agents: Record<Mode, Map<string, Agent>> = { agent: new Map(), skills: new Map(), "model-only": new Map() };
  for (const row of rows) {
    const key = agentKey(row);
    agents[row.mode].set(key, { model: row.model, harness: row.harness, effort: row.effort });
    const group = JSON.stringify([row.task_id, row.mode, key]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(row);
  }
  const byKey = (found: Map<string, Agent>) => [...found.values()].sort((a, b) => agentKey(a).localeCompare(agentKey(b), "en"));
  const tasks = new Map(evaluations.map((evaluation) => [evaluation.id, evaluation]));
  return assembleBoard({
    demo, attempts, runs: rows.length,
    agents: byKey(new Map([...agents.agent, ...agents.skills])), bareAgents: byKey(agents["model-only"]),
    evaluations: evaluations.map((evaluation) => ({
      id: evaluation.id, title: evaluation.title, pillar: evaluation.pillar, answer: evaluation.answer,
      topic: evaluation.topic, stack: evaluation.stack ?? null,
      description: evaluation.description, instruction: evaluation.instruction, modes: evaluation.modes,
      ...(evaluation.checks && { checks: evaluation.checks }),
    })),
    trials: (id, mode, key) => (groups.get(JSON.stringify([id, mode, key])) ?? [])
      .sort((a, b) => a.trial - b.trial).map((row) => rowTrial(tasks.get(id)!, row)),
  });
}

// The board from each model's trials on each task. The static site's files hold just the trials, so the browser comes
// through here too (src/payload.ts) and works out every score the way the build did.
export function assembleBoard({ demo, attempts, runs, agents, bareAgents, evaluations, trials }: {
  demo: boolean; attempts: number; runs: number;
  // The rows with a harness, and the Model only rows, in table order.
  agents: Agent[]; bareAgents: Agent[]; evaluations: DisplayEval[];
  trials: (id: string, mode: Mode, key: string) => Trial[];
}): BoardData {
  const tables = {} as BoardData["tables"];
  for (const mode of modes) {
    const columns = mode === "model-only" ? bareAgents : agents;
    const table: Table = { visible: visibleGroups(mode), agents: columns, pillars: {} as Table["pillars"], summaries: {} };
    // Agent tables hold every task, so the Agent and Skills rows line up for the skills lift. The Model only table
    // holds the tasks that declare it.
    const eligible = mode === "model-only"
      ? evaluations.filter((evaluation) => evaluation.modes.includes("model-only")) : evaluations;
    for (const pillar of pillars) {
      const evals = eligible.filter((evaluation) => evaluation.pillar === pillar).map((evaluation) => ({
        id: evaluation.id,
        cells: Object.fromEntries(columns.map((agent) => {
          const key = agentKey(agent);
          return [key, evalCell(evaluation, mode, trials(evaluation.id, mode, key), attempts)];
        })),
      }));
      table.pillars[pillar] = pillarRow(evals, columns);
    }
    tables[mode] = table;
  }
  // Each Agent row keeps its own harness-scored Knowledge cells in tables.agent.pillars.knowledge,
  // while its Model only Knowledge baseline (keyed by model and effort) sits alongside for harness uplift and drawers.
  const bareKnowledge = new Map(tables["model-only"].pillars.knowledge.evals.map((entry) => [entry.id, entry.cells]));
  const modelOnlyRows = evaluations.filter((evaluation) => evaluation.pillar === "knowledge").map((evaluation) => {
    const bareCells = bareKnowledge.get(evaluation.id);
    return {
      id: evaluation.id,
      cells: Object.fromEntries(agents.map((agent) => [agentKey(agent),
        bareCells?.[agentKey({ ...agent, harness: null })] ?? evalCell(evaluation, "model-only", [], attempts)])),
    };
  });
  return summarize({
    demo, attempts, tables, modelOnlyKnowledge: pillarRow(modelOnlyRows, agents),
    counts: { evals: evaluations.length, agents: agents.length, runs },
    evaluations: Object.fromEntries(evaluations.map((evaluation) => [evaluation.id, evaluation])),
  });
}

export function withoutSecurity(data: BoardData): BoardData {
  return summarize(data, ["security"]);
}

function summarize(data: Omit<BoardData, "lifts">, hidden: readonly Pillar[] = []): BoardData {
  const tables = { ...data.tables };
  for (const mode of modes) {
    const visible = visibleGroups(mode).filter((pillar) => !hidden.includes(pillar));
    const table: Table = { ...tables[mode], visible, summaries: {} };
    for (const agent of table.agents) table.summaries[agentKey(agent)] = agentSummary(table, agentKey(agent));
    tables[mode] = table;
  }
  const lifts: BoardData["lifts"] = {};
  const liftPillars = tables.agent.visible.filter((pillar) => pillar !== "knowledge");
  for (const key of Object.keys(tables.agent.summaries)) {
    const lift: AgentSummary["scores"] = { overall: null, build: null, act: null, security: null, knowledge: null };
    for (const pillar of liftPillars) {
      const agent = tables.agent.pillars[pillar].evals;
      const skills = tables.skills.pillars[pillar].evals;
      const paired = agent.map((entry, index) => skillLift(skills[index].cells[key].score, entry.cells[key].score));
      lift[pillar] = meanScore(paired);
    }
    lift.overall = weightedOverall(liftPillars.map((pillar) => ({ score: lift[pillar], tasks: pillarTasks(tables.agent.pillars[pillar], key) })));
    lifts[key] = lift;
  }
  return { ...data, tables, lifts };
}
