import type { Row } from "./rows";
import { isDefensiveTrial, isRefusedTrial } from "./refusals";
import { scoreTrial, type CheckTags, type TrialScore } from "./scoring";
export type { Row } from "./rows";

// The pillars whose tasks score with an agent. Knowledge scores without one: the board's Knowledge cells hold
// each configuration's Model only score (ADR 0053).
export const agentPillars = ["build", "act", "security"] as const;
export type AgentPillar = (typeof agentPillars)[number];
// Every task has one of these pillars. Knowledge holds the questions, which run in Model only and Agent.
export const pillars = ["build", "act", "security", "knowledge"] as const;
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

export interface Agent {
  model: string;
  agent: string | null;
  effort: string | null;
}

export type Trial = Pick<Row, "trial" | "status" | "checks" | "error_kind"
  | "total_seconds" | "cost_source" | "limit" | "paid_by" | "no_answer" | "rerouted_to" | "refusal"> & {
  // What the agent spent at API prices. The judge's cost is left out.
  cost: number | null;
  // The agent's input and output tokens, cached input included. Null with the cost: a row records both or neither,
  // and a missing count is saved as 0, so only the missing cost tells "unknown" from a real zero.
  tokens: number | null;
  score: TrialScore;
  issue: string;
  trajectoryUrl: string | null;
};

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
  // The agent's input and output tokens, cached input included, over the same trials as cost. Null with the cost.
  tokens: number | null;
}
export interface EvalCell extends Counts {
  state: "score" | "na" | "pending";
  trials: Trial[];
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
  summaries: Record<string, ConfigurationSummary>;
}
export interface ConfigurationSummary extends Omit<Counts, "score"> {
  scores: Record<Pillar | "overall", number | null>;
  medianTokens: number | null;
  // A subscription paid for some trial, so its cost is what the API would have charged.
  subscription: boolean;
}
export interface BoardData {
  demo: boolean;
  evaluations: Record<string, DisplayEval>;
  // tables.agent shows all four pillars. Its Knowledge cells hold the Model only score of the same model and effort,
  // so Overall, spend and marks count Knowledge the way the board shows it.
  tables: Record<Mode, Table>;
  // Each Agent configuration's own Knowledge cells, for the drawer that compares them with Model only.
  agentKnowledge: PillarRow;
  lifts: Record<string, Record<Pillar | "overall", number | null>>;
  counts: { evals: number; agents: number; runs: number };
}

function meanScore(scores: (number | null)[]): number | null {
  const scored = scores.filter((score): score is number => score !== null);
  return scored.length ? scored.reduce((sum, score) => sum + score, 0) / scored.length : null;
}

// Each pillar counts by its number of tasks, up to this cap (ADR 0035). At 25 tasks per pillar it is the plain average.
export const pillarTaskCap = 25;

// Overall from pillar scores. `tasks` counts the pillar's tasks in the view, the same for every configuration.
// Pillars without a score are skipped.
function weightedOverall(parts: { score: number | null; tasks: number }[]): number | null {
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
function knownTotal(values: (number | null)[]): number | null {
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

const visibleGroups = (mode: Mode): readonly Pillar[] => mode === "model-only" ? ["knowledge"] : pillars;

function median(values: (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : null;
}

export function agentKey(agent: Agent): string {
  return JSON.stringify([agent.model, agent.agent, agent.effort]);
}

function evalCell(evaluation: Eval, mode: Mode, rows: Row[], attempts: number): EvalCell {
  const scored = rows.filter((row) => row.status !== "error");
  const passed = scored.filter((row) => row.status === "passed").length;
  const trials = rows.sort((a, b) => a.trial - b.trial).map((row): Trial => {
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
      cost: row.model_cost_usd, tokens: row.model_cost_usd === null ? null : row.total_tokens, issue: errored ? "" : (row.error_reason ?? (row.limit
        ? [...new Set(Object.values(row.checks).filter((check) => !check.passed).map((check) => check.reason))].join(" ")
        : "")),
      trajectoryUrl: row.trajectory_url,
    };
  });
  return {
    state: !evaluation.modes.includes(mode) ? "na" : scored.length ? "score" : "pending",
    score: meanScore(trials.map((trial) => trial.score.value)),
    refused: trials.filter(isRefusedTrial).length,
    defensive: trials.filter(isDefensiveTrial).length,
    passed, total: scored.length, errors: rows.length - scored.length,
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

function configurationSummary({ pillars: rows, visible }: Table, key: string): ConfigurationSummary {
  const summary = scoreSummary(visible.map((pillar) => rows[pillar].cells[key]));
  const trials = visible.flatMap((pillar) => rows[pillar].evals.flatMap((entry) => entry.cells[key].trials));
  const scored = trials.filter((trial) => trial.status !== "error");
  const overall = weightedOverall(visible.map((pillar) => ({ score: rows[pillar].cells[key].score, tasks: pillarTasks(rows[pillar], key) })));
  const scores: ConfigurationSummary["scores"] = { overall, build: null, act: null, security: null, knowledge: null };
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
    agents[row.mode].set(key, { model: row.model, agent: row.agent, effort: row.effort });
    const group = JSON.stringify([row.task_id, row.mode, key]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(row);
  }
  const tables = {} as BoardData["tables"];
  const configurations = new Map([...agents.agent, ...agents.skills]);
  for (const mode of modes) {
    const columns = [...(mode === "model-only" ? agents["model-only"] : configurations).values()]
      .sort((a, b) => agentKey(a).localeCompare(agentKey(b), "en"));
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
          return [key, evalCell(evaluation, mode, groups.get(JSON.stringify([evaluation.id, mode, key])) ?? [], attempts)];
        })),
      }));
      table.pillars[pillar] = pillarRow(evals, columns);
    }
    tables[mode] = table;
  }
  // The Agent table's Knowledge cells move aside for the drawer. In their place each configuration reuses the
  // Model only cell already built for its model and effort, the score the board shows for Knowledge.
  const agentKnowledge = tables.agent.pillars.knowledge;
  const bareKnowledge = new Map(tables["model-only"].pillars.knowledge.evals.map((entry) => [entry.id, entry.cells]));
  const knowledge = evaluations.filter((evaluation) => evaluation.pillar === "knowledge").map((evaluation) => {
    const bareCells = bareKnowledge.get(evaluation.id);
    return {
      id: evaluation.id,
      cells: Object.fromEntries(tables.agent.agents.map((agent) => {
        const bare = agentKey({ ...agent, agent: null });
        return [agentKey(agent), bareCells?.[bare] ?? evalCell(evaluation, "model-only", [], attempts)];
      })),
    };
  });
  tables.agent = { ...tables.agent, pillars: { ...tables.agent.pillars, knowledge: pillarRow(knowledge, tables.agent.agents) } };
  return summarize({
    demo, tables, agentKnowledge, counts: { evals: evaluations.length, agents: configurations.size, runs: rows.length },
    evaluations: Object.fromEntries(evaluations.map((evaluation) => [evaluation.id, {
      id: evaluation.id, title: evaluation.title, pillar: evaluation.pillar, answer: evaluation.answer,
      topic: evaluation.topic, stack: evaluation.stack ?? null,
      description: evaluation.description, instruction: evaluation.instruction, modes: evaluation.modes,
      ...(evaluation.checks && { checks: evaluation.checks }),
    }])),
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
    for (const agent of table.agents) table.summaries[agentKey(agent)] = configurationSummary(table, agentKey(agent));
    tables[mode] = table;
  }
  const lifts: BoardData["lifts"] = {};
  const liftPillars = tables.agent.visible.filter((pillar) => pillar !== "knowledge");
  for (const key of Object.keys(tables.agent.summaries)) {
    const lift: ConfigurationSummary["scores"] = { overall: null, build: null, act: null, security: null, knowledge: null };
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
