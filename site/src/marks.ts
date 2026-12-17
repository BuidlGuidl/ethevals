import { agentKey, type Agent, type EvalCell, type Pillar, type Table } from "./board";
import { isReroutedTrial, reroutedCount } from "./reroutes";

const marked = (table: Table, key: string, missing: boolean) => {
  const summary = table.summaries[key];
  return summary.refused > 0 || summary.defensive > 0 || (missing && summary.missing > 0) || reroutedCount(table, key, "overall") > 0;
};

// Whether Results shows a mark the Legend explains: refused, defensive, rerouted or unscored.
export const tableHasMarks = (table: Table) => table.agents.some((agent) => marked(table, agentKey(agent), true));

// Compare shows refused, defensive and rerouted marks for its selected configurations only, and no unscored marks.
export const comparisonHasMarks = (table: Table, selected: Agent[]) => selected.some((agent) => marked(table, agentKey(agent), false));

export type StatusKind = "refusal" | "defensive" | "reroute" | "unscored";

// Which tasks a status bar filter keeps.
export function matchesStatus(kind: StatusKind, cell: EvalCell): boolean {
  if (kind === "refusal") return cell.refused > 0;
  if (kind === "defensive") return cell.defensive > 0;
  if (kind === "reroute") return cell.trials.some(isReroutedTrial);
  return cell.missing > 0;
}

// The drawer's task list for one configuration: every pillar in scope, or one, narrowed by a status bar filter.
// A filter drops the pillars it empties; without one, an empty pillar stays so the drawer can say it has no tasks.
export function filterDrawerTasks(table: Table, key: string, pillar: Pillar | undefined, filter: StatusKind | null) {
  const groups = table.visible.filter((value) => !pillar || pillar === value).map((value) => ({
    value, entries: table.pillars[value].evals.filter((entry) => entry.cells[key].state !== "na"),
  }));
  const total = groups.reduce((sum, { entries }) => sum + entries.length, 0);
  if (!filter) return { groups, shown: total, total };
  const shown = groups
    .map(({ value, entries }) => ({ value, entries: entries.filter((entry) => matchesStatus(filter, entry.cells[key])) }))
    .filter(({ entries }) => entries.length);
  return { groups: shown, shown: shown.reduce((sum, { entries }) => sum + entries.length, 0), total };
}
