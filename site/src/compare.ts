import { agentKey, pillars, type Agent, type EvalCell, type Pillar, type PillarRow, type Table, type Trial } from "./board";
import { modelLabel, programLabel } from "./labels";
import { cellRefusalSplit, isRefusedTrial, type RefusalSplit } from "./refusals";
import { boardRerouteLines } from "./reroutes";

// Compare's own math: pillar toggles, the shared non-refused view, equal-pillar Overall, presets and ranking.
// It takes the table and the pillars to count, and knows no mode by name.

export const maxPicks = 5;
export type Scope = Pillar | "overall";

// What one configuration scored and spent on one row of Compare.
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

export type ConfigMeasures = { overall: Measure } & Partial<Record<Pillar, Measure>>;
export interface ExcludedTask { id: string; refusedBy: string[]; unscoredBy: string[] }
export interface Coverage { pillar: Pillar; pool: string[]; kept: string[]; excluded: ExcludedTask[] }

export interface CompareInput {
  table: Table;
  // Pillars with tasks applicable to this table's mode.
  availablePillars: readonly Pillar[];
  // False in a mode without pillars: Overall averages every task, and there are no toggles or shared view.
  showPillars: boolean;
  activePillars: readonly Pillar[];
  selectedKeys: readonly string[];
  shared: boolean;
}

export interface CompareResult {
  // Overall, then each active pillar when the mode has pillars.
  scopes: Scope[];
  // Selected configurations by Overall, best first.
  ranked: string[];
  measures: Record<string, ConfigMeasures>;
  // One entry per active pillar when the mode has pillars and at least two configurations are selected.
  coverage: Coverage[];
  // The shared view applies only with pillars and at least two configurations.
  shared: boolean;
  // Tasks behind the scores: every task in the active pillars, or only the shared ones.
  tasks: number;
}

// Tasks that actually apply to the table's mode (excluding `state === "na"` placeholders).
const modeEvals = (row: PillarRow) => row.evals.filter((entry) => Object.values(entry.cells).some((cell) => cell.state !== "na"));

export const availablePillars = (table: Table) => pillars.filter((pillar) => modeEvals(table.pillars[pillar]).length > 0);

// `<pillar>=0` turns a pillar off. Turning them all off would leave no Overall, so that link shows them all.
export function readActivePillars(query: URLSearchParams, available: readonly Pillar[]): Pillar[] {
  const active = available.filter((pillar) => query.get(pillar) !== "0");
  return active.length ? active : [...available];
}

// The query values that turn one pillar on or off, keeping at least one on.
export function togglePillar(pillar: Pillar, active: readonly Pillar[], available: readonly Pillar[]): Record<string, string | null> {
  const on = active.includes(pillar);
  if (on && active.length === 1) return {};
  const next = on ? active.filter((value) => value !== pillar) : [...active, pillar];
  return Object.fromEntries(available.map((value) => [value, next.includes(value) ? null : "0"]));
}

// Ignore malformed or stale configuration links without hiding the page.
export function readPick(value: string | null, keys: readonly string[]): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is string => typeof key === "string" && keys.includes(key)))].slice(0, maxPicks) : [];
  } catch { return []; }
}

const mean = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};
const knownTotal = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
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

function baseOverallScore(table: Table, key: string, active: readonly Pillar[], showPillars: boolean): number | null {
  if (!showPillars) return mean(active.flatMap((pillar) => modeEvals(table.pillars[pillar]).map((entry) => entry.cells[key].score)));
  return mean(active.map((pillar) => mean(modeEvals(table.pillars[pillar]).map((entry) => entry.cells[key].score))));
}

export function compare({ table, availablePillars: available, showPillars, activePillars, selectedKeys, shared: wanted }: CompareInput): CompareResult {
  const active = showPillars ? activePillars : available;
  const covered = showPillars && selectedKeys.length >= 2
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
    const cells = (scope === "overall" ? active : [scope]).flatMap((pillar) => scoped(pillar).map((entry) => entry.cells[key]));
    const countedCells = cells.map((cell) => ({ trials: counted(cell) }));
    const trials = countedCells.flatMap((cell) => cell.trials);
    const split = sumSplits(countedCells);
    return {
      score,
      cost: knownTotal(cells.map((cell) => cell.cost)), tokens: knownTotal(cells.map((cell) => cell.tokens)),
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
    const overall = showPillars ? mean(active.map((pillar) => pillarMeasures[pillar]!.score))
      : mean(active.flatMap((pillar) => scoped(pillar).map((entry) => entry.cells[key].score)));
    measures[key] = { ...pillarMeasures, overall: measure(key, "overall", overall) };
  }
  return {
    scopes: showPillars ? ["overall", ...active] : ["overall"],
    ranked: [...selectedKeys].sort(byScore((key) => measures[key].overall.score)),
    measures, coverage: covered, shared,
    tasks: active.reduce((sum, pillar) => sum + scoped(pillar).length, 0),
  };
}

// Every configuration by Overall over the active pillars, without the shared view: the rail order, the default pick and the presets.
export function rankAll({ table, availablePillars: available, showPillars, activePillars }: Omit<CompareInput, "selectedKeys" | "shared">): string[] {
  const active = showPillars ? activePillars : available;
  const scores = new Map(table.agents.map((agent) => {
    const key = agentKey(agent);
    return [key, baseOverallScore(table, key, active, showPillars)] as const;
  }));
  return [...scores.keys()].sort(byScore((key) => scores.get(key) ?? null));
}

export const presetNames = ["Top 5", "Anthropic", "OpenAI", "Open-weight"] as const;
// Open-weight models reach the board through OpenRouter, beside closed ones, so the vendor decides.
const openWeight = ["openrouter/deepseek/", "openrouter/moonshotai/", "openrouter/z-ai/"];
const groups: Record<(typeof presetNames)[number], ((model: string) => boolean) | null> = {
  "Top 5": null,
  Anthropic: (model) => model.startsWith("anthropic/"),
  OpenAI: (model) => model.startsWith("openai/"),
  "Open-weight": (model) => openWeight.some((prefix) => model.startsWith(prefix)),
};

// Each preset picks the best configurations in its group, up to five. Groups with fewer than two configurations are left out.
export function quickPresets(table: Table, ranked: readonly string[]): { name: (typeof presetNames)[number]; keys: string[] }[] {
  const models = new Map(table.agents.map((agent) => [agentKey(agent), agent.model]));
  return presetNames.map((name) => {
    const fits = groups[name];
    return { name, keys: ranked.filter((key) => !fits || fits(models.get(key) ?? "")).slice(0, maxPicks) };
  }).filter((preset) => preset.keys.length >= 2);
}

export const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key) => b.includes(key));

// The model name, with the program and effort only when another configuration in `among` has the same name.
export function shortLabel(agent: Agent, among: readonly Agent[]): string {
  const name = modelLabel(agent.model);
  const twin = among.some((other) => agentKey(other) !== agentKey(agent) && modelLabel(other.model) === name);
  if (!twin) return name;
  return [name, agent.agent && programLabel(agent.agent), agent.effort && `effort ${agent.effort}`].filter(Boolean).join(" · ");
}

// Selected models carried to another mode: keep exact configuration keys when present, otherwise match by model, best first.
export function carryPick(selected: readonly Agent[], ranked: readonly string[], table: Table): string[] {
  const byKey = new Map(table.agents.map((agent) => [agentKey(agent), agent]));
  const exact = selected.map(agentKey).filter((key) => byKey.has(key));
  const kept = new Set(exact);
  const models = new Set(selected.filter((agent) => !kept.has(agentKey(agent))).map((agent) => agent.model));
  const seen = new Set(exact.map((key) => byKey.get(key)!.model));
  const matched = ranked.filter((key) => {
    if (kept.has(key)) return false;
    const model = byKey.get(key)?.model;
    if (!model || !models.has(model) || seen.has(model)) return false;
    seen.add(model);
    return true;
  });
  return [...exact, ...matched].slice(0, maxPicks);
}
