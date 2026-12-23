import { agentKey, knownTotal, pillars, weightedOverall, type Agent, type EvalCell, type Pillar, type PillarRow, type Table, type Trial } from "./board";
import { harnessLabel, modelLabel } from "./labels";
import { cellRefusalSplit, isRefusedTrial, type RefusalSplit } from "./refusals";
import { boardRerouteLines } from "./reroutes";
import { overallStanding, standingRerouteLines, type Standings } from "./standings";

// Compare's own math: pillar toggles, the shared non-refused view, ADR 0035 weighted Overall, presets and ranking.

const topPresetSize = 5;
export type Scope = Pillar | "overall";

// What one model scored and spent on one row of Compare.
export interface Measure {
  score: number | null;
  // What all trials on the row's tasks cost, refused and errored trials included.
  cost: number | null;
  tokens: number | null;
  subscription: boolean;
  // Refused trials by source, and defensive trials, among the trials that count in the score.
  split: RefusalSplit;
  // Refused trials out of scored trials, for the Security ratio.
  refused: number;
  scored: number;
  reroute: string[] | undefined;
}

export type ModelMeasures = { overall: Measure } & Partial<Record<Pillar, Measure>>;
export interface ExcludedTask { id: string; refusedBy: string[]; unscoredBy: string[] }
export interface Coverage { pillar: Pillar; pool: string[]; kept: string[]; excluded: ExcludedTask[] }

export interface CompareInput {
  table: Table;
  activePillars: readonly Pillar[];
  selectedKeys: readonly string[];
  shared: boolean;
}

export interface CompareResult {
  // Overall, then each active pillar.
  scopes: Scope[];
  // Selected models by Overall, best first.
  ranked: string[];
  measures: Record<string, ModelMeasures>;
  // One entry per active pillar when at least two models are selected.
  coverage: Coverage[];
  // The shared view applies when at least two models are selected.
  shared: boolean;
  // Tasks behind the scores: every task in the active pillars, or only the shared ones.
  tasks: number;
}

// Tasks that actually apply to the table (excluding `state === "na"` placeholders).
const modeEvals = (row: PillarRow) => row.evals.filter((entry) => Object.values(entry.cells).some((cell) => cell.state !== "na"));

export const availablePillars = (standings: Standings) => pillars.filter((pillar) => standings.pillars[pillar].tasks > 0);

const pillarOff = (query: URLSearchParams, pillar: Pillar) =>
  query.get(pillar) === "0" || (pillar === "knowledge" && (query.get("concepts") === "0" || query.get("questions") === "0"));

// `<pillar>=0` turns a pillar off. Turning them all off would leave no Overall, so that link shows them all.
export function readActivePillars(query: URLSearchParams, available: readonly Pillar[]): Pillar[] {
  const active = available.filter((pillar) => !pillarOff(query, pillar));
  return active.length ? active : [...available];
}

// The query values that turn one pillar on or off, keeping at least one on.
export function togglePillar(pillar: Pillar, active: readonly Pillar[], available: readonly Pillar[]): Record<string, string | null> {
  const on = active.includes(pillar);
  if (on && active.length === 1) return {};
  const next = on ? active.filter((value) => value !== pillar) : [...active, pillar];
  return { concepts: null, questions: null, ...Object.fromEntries(available.map((value) => [value, next.includes(value) ? null : "0"])) };
}

// Ignore malformed or stale model links without hiding the page.
export function readPick(value: string | null, keys: readonly string[]): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is string => typeof key === "string" && keys.includes(key)))] : [];
  } catch { return []; }
}

const mean = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};

// Trials that count in the shared view: scored and not refused. Defensive trials keep their credit.
const survivors = (cell: EvalCell): Trial[] => cell.trials.filter((trial) => trial.score.value !== null && !isRefusedTrial(trial));

function sumSplits(cells: Pick<EvalCell, "trials">[]): RefusalSplit {
  const split = { provider: 0, model: 0, defensive: 0 };
  for (const cell of cells) {
    const one = cellRefusalSplit(cell);
    split.provider += one.provider; split.model += one.model; split.defensive += one.defensive;
  }
  return split;
}

function coverage(row: PillarRow, pillar: Pillar, keys: readonly string[]): Coverage {
  const pool = modeEvals(row);
  const kept: string[] = [], excluded: ExcludedTask[] = [];
  for (const entry of pool) {
    const blocked = keys.filter((key) => survivors(entry.cells[key]).length === 0);
    if (!blocked.length) { kept.push(entry.id); continue; }
    const refusedBy = blocked.filter((key) => entry.cells[key].trials.some(isRefusedTrial));
    excluded.push({ id: entry.id, refusedBy, unscoredBy: blocked.filter((key) => !refusedBy.includes(key)) });
  }
  return { pillar, pool: pool.map((entry) => entry.id), kept, excluded };
}

const byScore = (scoreOf: (key: string) => number | null) => (a: string, b: string) => {
  const x = scoreOf(a), y = scoreOf(b);
  if (x !== y) { if (x === null) return 1; if (y === null) return -1; return y - x; }
  return a.localeCompare(b, "en");
};

// Compare without the shared view, from each model's totals alone. It gives what `compare` gives with `shared` off, except
// for the coverage, which needs every task.
export function compareStandings(standings: Standings, active: readonly Pillar[], selectedKeys: readonly string[]): CompareResult {
  const rows = new Map(standings.agents.map((agent, index) => [agentKey(agent), index]));
  const measure = (key: string, scope: Scope): Measure => {
    const index = rows.get(key)!;
    const standing = scope === "overall" ? overallStanding(standings, index, active) : standings.pillars[scope].models[index];
    const { score, cost, tokens, subscription, scored, provider, model, defensive } = standing;
    return { score, cost, tokens, subscription, scored, split: { provider, model, defensive }, refused: provider + model,
      reroute: standingRerouteLines(standings, standing, scope, active) };
  };
  const scopes: Scope[] = ["overall", ...active];
  const measures = Object.fromEntries(selectedKeys.map((key) =>
    [key, Object.fromEntries(scopes.map((scope) => [scope, measure(key, scope)])) as ModelMeasures]));
  return {
    scopes, measures, ranked: [...selectedKeys].sort(byScore((key) => measures[key].overall.score)), coverage: [], shared: false,
    tasks: active.reduce((sum, pillar) => sum + standings.pillars[pillar].tasks, 0),
  };
}

export function compare({ table, activePillars: active, selectedKeys, shared: wanted }: CompareInput): CompareResult {
  const covered = selectedKeys.length >= 2
    ? active.map((pillar) => coverage(table.pillars[pillar], pillar, selectedKeys)) : [];
  const shared = wanted && covered.length > 0;
  const keptIds = new Map(covered.map((entry) => [entry.pillar, new Set(entry.kept)]));
  // The tasks each active pillar counts, and the trials on them that count in the score.
  const scoped = (pillar: Pillar) => modeEvals(table.pillars[pillar]).filter((entry) => !shared || keptIds.get(pillar)!.has(entry.id));
  const counted = (cell: EvalCell) => shared ? survivors(cell) : cell.trials;
  // Minimal narrowed pillar view so boardRerouteLines keeps the board's exact reroute wording.
  const rerouteView = {
    visible: active,
    pillars: Object.fromEntries(pillars.map((pillar) => [pillar, {
      evals: active.includes(pillar) ? scoped(pillar).map((entry) => ({
        id: entry.id,
        cells: Object.fromEntries(selectedKeys.map((key) => [key, { state: entry.cells[key].state, trials: counted(entry.cells[key]) }])),
      })) : [],
    }])),
  } as unknown as Table;

  const measure = (key: string, scope: Scope, score: number | null): Measure => {
    const byPillar = (scope === "overall" ? active : [scope]).map((pillar) => scoped(pillar).map((entry) => entry.cells[key]));
    const cells = byPillar.flat();
    // Pillar by pillar, in the order the page's own totals add up. Another order can round to another cent.
    const spent = (value: "cost" | "tokens") => knownTotal(byPillar.map((row) => knownTotal(row.map((cell) => cell[value]))));
    const countedCells = cells.map((cell) => ({ trials: counted(cell) }));
    const trials = countedCells.flatMap((cell) => cell.trials);
    const split = sumSplits(countedCells);
    return {
      score,
      cost: spent("cost"), tokens: spent("tokens"),
      subscription: cells.some((cell) => cell.trials.some((trial) => trial.paid_by === "plan")),
      split, refused: split.provider + split.model, scored: trials.filter((trial) => trial.score.value !== null).length,
      reroute: boardRerouteLines(rerouteView, key, scope),
    };
  };
  const taskScore = (cell: EvalCell) => shared ? mean(survivors(cell).map((trial) => trial.score.value)) : cell.score;

  const measures: CompareResult["measures"] = {};
  for (const key of selectedKeys) {
    const pillarMeasures: Partial<Record<Pillar, Measure>> = {};
    for (const pillar of active) pillarMeasures[pillar] = measure(key, pillar, mean(scoped(pillar).map((entry) => taskScore(entry.cells[key]))));
    const overall = weightedOverall(active.map((pillar) => ({ score: pillarMeasures[pillar]!.score, tasks: scoped(pillar).length })));
    measures[key] = { ...pillarMeasures, overall: measure(key, "overall", overall) };
  }
  return {
    scopes: ["overall", ...active],
    ranked: [...selectedKeys].sort(byScore((key) => measures[key].overall.score)),
    measures, coverage: covered, shared,
    tasks: active.reduce((sum, pillar) => sum + scoped(pillar).length, 0),
  };
}

// The selected models by one row's score, best first. Ties keep their Overall order.
export function rankBy(result: CompareResult, scope: Scope): string[] {
  const score = (key: string) => result.measures[key][scope]?.score ?? -1;
  return [...result.ranked].sort((a, b) => score(b) - score(a));
}

// Model only Knowledge baseline over the same task set Compare scores (all Knowledge tasks, or shared ones when shared=1).
export function modelOnlyKnowledgeScores(row: PillarRow, result: CompareResult): Record<string, number | null> {
  const entry = result.coverage.find((item) => item.pillar === "knowledge");
  const kept = result.shared && entry ? new Set(entry.kept) : null;
  const scoped = kept ? row.evals.filter((item) => kept.has(item.id)) : row.evals;
  const cellScore = (cell: EvalCell | undefined) => !cell ? null : result.shared ? mean(survivors(cell).map((trial) => trial.score.value)) : cell.score;
  return Object.fromEntries(result.ranked.map((key) => [key, mean(scoped.map((item) => cellScore(item.cells[key])))]));
}

// Every model by Overall over the active pillars, without the shared view: the rail order, the default pick and the presets.
export const rankAll = (standings: Standings, activePillars: readonly Pillar[]) =>
  compareStandings(standings, activePillars, standings.agents.map(agentKey)).ranked;

const presetNames = ["Top 5", "Anthropic", "OpenAI", "Open-weight"] as const;
// Open-weight models reach the board through OpenRouter, beside closed ones, so the vendor decides.
const openWeight = ["openrouter/amazon/", "openrouter/deepseek/", "openrouter/meta/", "openrouter/moonshotai/", "openrouter/z-ai/"];
export const isOpenWeight = (model: string): boolean => openWeight.some((prefix) => model.startsWith(prefix));
const groups: Record<(typeof presetNames)[number], ((model: string) => boolean) | null> = {
  "Top 5": null,
  Anthropic: (model) => model.startsWith("anthropic/"),
  OpenAI: (model) => model.startsWith("openai/"),
  "Open-weight": isOpenWeight,
};

// Top 5 picks the five highest-ranked models; each group preset picks every model in its group. Groups with fewer than two models are left out.
export function quickPresets(table: Pick<Table, "agents">, ranked: readonly string[]): { name: (typeof presetNames)[number]; keys: string[] }[] {
  const models = new Map(table.agents.map((agent) => [agentKey(agent), agent.model]));
  return presetNames.map((name) => {
    const fits = groups[name];
    const keys = fits ? ranked.filter((key) => fits(models.get(key) ?? "")) : ranked.slice(0, topPresetSize);
    return { name, keys };
  }).filter((preset) => preset.keys.length >= 2);
}

export const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key) => b.includes(key));

// The model name, with the harness and effort only when another model in `among` has the same name.
export function shortLabel(agent: Agent, among: readonly Agent[]): string {
  const name = modelLabel(agent.model);
  const twin = among.some((other) => agentKey(other) !== agentKey(agent) && modelLabel(other.model) === name);
  if (!twin) return name;
  return [name, agent.harness && harnessLabel(agent.harness), agent.effort && `effort ${agent.effort}`].filter(Boolean).join(" · ");
}
