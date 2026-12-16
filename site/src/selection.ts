import { agentKey, type Agent, type BoardData, type DisplayEval, type Mode, type Pillar } from "./board";
import { taskSlug } from "./task-id";

export type Selection = { agent: Agent; mode: Mode; pillar?: Pillar; evaluation?: DisplayEval; fromList?: true; run?: number };

export function encodeSelection(selection: Selection): string {
  return JSON.stringify({ agent: agentKey(selection.agent), mode: selection.mode, pillar: selection.pillar,
    eval: selection.evaluation?.id, list: selection.fromList, run: selection.run });
}

export function decodeSelection(query: URLSearchParams, data: BoardData): Selection | null {
  try {
    const value = JSON.parse(query.get("d") ?? "null");
    if (!value || !["internet", "skills", "vanilla"].includes(value.mode)) return null;
    const mode: Mode = value.mode;
    const agent = data.tables[mode].agents.find((item) => agentKey(item) === value.agent);
    const visible = data.tables[mode].visible;
    if (!agent || (value.pillar !== undefined && !visible.includes(value.pillar))) return null;
    if (value.eval !== undefined && typeof value.eval !== "string") return null;
    const id = value.eval === undefined ? undefined : taskSlug(value.eval);
    if (id !== undefined && !Object.hasOwn(data.evaluations, id)) return null;
    const evaluation = id === undefined ? undefined : data.evaluations[id];
    // A link from a pillar drawer can name the task's old folder.
    const pillar = evaluation && value.eval === `${value.pillar}/${id}` ? evaluation.pillar : value.pillar;
    if (evaluation && (!visible.includes(evaluation.pillar) || !evaluation.modes.includes(mode) || (pillar && evaluation.pillar !== pillar))) return null;
    if (value.run !== undefined && (!evaluation || !Number.isInteger(value.run)
      || !data.tables[mode].pillars[evaluation.pillar].evals.find((entry) => entry.id === evaluation.id)
        ?.cells[agentKey(agent)].trials.some((trial) => trial.trial === value.run))) return null;
    return { agent, mode, pillar, evaluation, fromList: value.list === true ? true : undefined, run: value.run };
  } catch { return null; }
}
