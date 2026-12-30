import { upliftDelta } from "../components/knowledge-uplift";
import { agentKey, pillars, type Agent, type BoardData, type EvalCell, type Pillar } from "./board";
import { isOpenWeight } from "./compare";
import { boardStandings, overallStanding, type BoardShell, type Standing, type Standings } from "./standings";

// The skills page compares each model's Agent and Agent + Skills scores on the tasks that ran in both modes.

// Which way a task's score moved with skills, for any of the models. A task can move both ways.
export type TaskChange = { gain: boolean; drop: boolean };
export const changeFilters = ["gains", "drops", "changed"] as const;
export type ChangeFilter = (typeof changeFilters)[number];

// How many trials each model has on a task in one mode: the range, and where a model has more than the least on a pillar.
export type TrialCounts = { least: number; most: number; more: { pillars: Pillar[]; count: string; agents: Agent[] }[] };

export const range = (least: number, most: number) => least === most ? `${least}` : `${least}–${most}`;

function trialCounts({ tables: { agent, skills } }: BoardData): TrialCounts {
  const places = pillars.flatMap((pillar) => agent.agents.map((model) => {
    const counts = [agent, skills].flatMap((table) => table.pillars[pillar].evals.map((entry) => entry.cells[agentKey(model)].trials.length)).filter(Boolean);
    return { pillar, model, least: Math.min(...counts), most: Math.max(...counts) };
  })).filter(({ most }) => most > 0);
  if (!places.length) return { least: 0, most: 0, more: [] };
  const least = Math.min(...places.map((place) => place.least)), more = new Map<string, TrialCounts["more"][number]>();
  // Pillars where the same models have the same number of trials share one entry.
  for (const pillar of pillars) {
    const above = places.filter((place) => place.pillar === pillar && place.most > least);
    for (const count of new Set(above.map((place) => range(place.least, place.most)))) {
      const agents = above.filter((place) => range(place.least, place.most) === count).map(({ model }) => model);
      const key = JSON.stringify([count, agents.map(agentKey)]);
      if (!more.has(key)) more.set(key, { pillars: [], count, agents });
      more.get(key)!.pillars.push(pillar);
    }
  }
  return { least, most: Math.max(...places.map((place) => place.most)), more: [...more.values()] };
}

// What the skills page carries inline: the usual shell, whose standings are the Agent mode's, and the Skills mode's beside it.
export interface SkillsShell extends BoardShell {
  skills: Standings;
  // Each task's change by pillar, for the filters. It follows the order of `topics`.
  changes: Record<Pillar, TaskChange[]>;
  skillsHash: string;
  // Trials whose cost was not recorded.
  unpriced: number;
  trials: TrialCounts;
  // How many trials of a task the main board counts.
  boardTrials: number;
}

// The skill bundles behind each skills hash. The page names a bundle only when its hash is the one the trials ran with.
const bundles: Record<string, { name: string; url: string; skills: number }> = {
  "100330e87c44427fdc1ed134b8f73e54c2eeef35a5d41172928383a63937894b": {
    name: "austintgriffith/ethskills@6dfd325dceda", url: "https://github.com/austintgriffith/ethskills/tree/6dfd325dceda", skills: 21,
  },
};
export const skillBundle = (hash: string) => Object.hasOwn(bundles, hash) ? bundles[hash] : undefined;

export function skillsShell(data: BoardData, skillsHash: string): Omit<SkillsShell, keyof BoardShell | "boardTrials"> {
  const { agent, skills } = data.tables, keys = agent.agents.map(agentKey);
  const cells = pillars.flatMap((pillar) => [agent, skills].flatMap((table) => table.pillars[pillar].evals.flatMap((entry) => Object.values(entry.cells))));
  return {
    skills: boardStandings(data, "skills"), skillsHash, trials: trialCounts(data),
    unpriced: cells.flatMap((cell) => cell.trials).filter((trial) => trial.cost === null).length,
    changes: Object.fromEntries(pillars.map((pillar) => [pillar, agent.pillars[pillar].evals.map((entry, index) => {
      const deltas = keys.map((key) => upliftDelta(entry.cells[key].score, skills.pillars[pillar].evals[index].cells[key].score) ?? 0);
      return { gain: deltas.some((delta) => delta > 0), drop: deltas.some((delta) => delta < 0) };
    })])) as SkillsShell["changes"],
  };
}

// The pillars with a task that ran in both modes.
export const pairedPillars = ({ standings }: Pick<BoardShell, "standings">) => pillars.filter((pillar) => standings.pillars[pillar].tasks > 0);

// Open-weight models first, then the rest, each by its Agent Overall. Every part of the page lists models in this order.
export function skillsModels({ standings }: Pick<BoardShell, "standings">): { agent: Agent; index: number; openWeight: boolean }[] {
  const active = pairedPillars({ standings });
  return standings.agents.map((agent, index) => ({ agent, index, openWeight: isOpenWeight(agent.model), score: overallStanding(standings, index, active).score ?? -1 }))
    .sort((a, b) => Number(b.openWeight) - Number(a.openWeight) || b.score - a.score || agentKey(a.agent).localeCompare(agentKey(b.agent), "en"))
    .map(({ agent, index, openWeight }) => ({ agent, index, openWeight }));
}

// One model's totals in both modes, on a pillar or Overall. The scorecard and the drawer behind it both show these.
export function skillsPair(shell: Pick<SkillsShell, "standings" | "skills">, agent: Agent, pillar?: Pillar): { agent: Standing; skills: Standing } {
  const index = shell.standings.agents.findIndex((other) => agentKey(other) === agentKey(agent)), active = pairedPillars(shell);
  const total = (standings: Standings) => pillar ? standings.pillars[pillar].models[index] : overallStanding(standings, index, active);
  return { agent: total(shell.standings), skills: total(shell.skills) };
}

// A change between two average scores, in tenths of a point: averages move by less than a whole one. It rounds once, from
// the exact scores, and a change that rounds to zero has no sign.
export const averageChange = (agent: number, skills: number) => Math.round((skills - agent) * 1000) / 10;

export const outcomes = ["gained", "dropped", "unchanged"] as const;
export type Outcome = (typeof outcomes)[number];
export type PairedTask = { id: string; agent: EvalCell; skills: EvalCell; delta: number; outcome: Outcome };

// The tasks behind a model's score on a pillar, or on each pillar for Overall. It leaves out a task without a score in both modes.
export function pairedTasks({ tables: { agent: before, skills: after } }: BoardData, agent: Agent, only?: Pillar): { pillar: Pillar; tasks: PairedTask[] }[] {
  const key = agentKey(agent);
  return pillars.filter((pillar) => !only || pillar === only).map((pillar) => ({ pillar, tasks: before.pillars[pillar].evals.flatMap(({ id, cells }, index) => {
    const pair = { agent: cells[key], skills: after.pillars[pillar].evals[index].cells[key] }, delta = upliftDelta(pair.agent.score, pair.skills.score);
    return delta === null ? [] : [{ id, ...pair, delta, outcome: delta > 0 ? "gained" as const : delta < 0 ? "dropped" as const : "unchanged" as const }];
  }) })).filter(({ tasks }) => tasks.length);
}

const matches = (filter: ChangeFilter | undefined, { gain, drop }: TaskChange) =>
  !filter || (filter === "gains" ? gain : filter === "drops" ? drop : gain || drop);

// The task filters in the URL, and what each button counts: the tasks that it would show with the other filter as it is.
export function skillsFilters(shell: Pick<SkillsShell, "standings" | "changes">, query: URLSearchParams) {
  const available = pairedPillars(shell);
  const pillar = available.find((value) => value === query.get("pillar")), change = changeFilters.find((value) => value === query.get("change"));
  const count = (inPillar: Pillar | undefined, inChange: ChangeFilter | undefined) => available.filter((value) => !inPillar || value === inPillar)
    .reduce((sum, value) => sum + shell.changes[value].filter((task) => matches(inChange, task)).length, 0);
  return {
    available, pillar, change, shown: count(pillar, change), total: count(undefined, undefined),
    countPillar: (value: Pillar) => count(value, change), countChange: (value: ChangeFilter | undefined) => count(pillar, value),
    // Whether the task at `index` of a pillar's list passes both filters.
    keeps: (value: Pillar, index: number) => (!pillar || value === pillar) && matches(change, shell.changes[value][index]),
  };
}
