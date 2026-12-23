import { agentKey, canonicalPillar, visibleGroups, type Agent, type BoardData, type DisplayEval, type Mode, type Pillar, type Table, type Trial } from "./board";
import { canonicalMode } from "./modes";
import type { BoardShell } from "./standings";
import { taskSlug } from "./task-id";

// A Knowledge task in the Agent table has trials in two modes. `trialMode` says which mode's trial `run` names.
// The board always writes `trialMode` for Knowledge trials; an older link with a `run` and no `trialMode` came from
// v1's Internet (Agent) table and resolves to the Agent trial.
export type TrialMode = "model-only" | "agent";
export type Selection = { agent: Agent; mode: Mode; pillar?: Pillar; evaluation?: DisplayEval; fromList?: true; run?: number; trialMode?: TrialMode };

export function encodeSelection(selection: Selection): string {
  return JSON.stringify({ agent: agentKey(selection.agent), mode: selection.mode, pillar: selection.pillar,
    eval: selection.evaluation?.id, list: selection.fromList, run: selection.run, trialMode: selection.trialMode });
}

// The Knowledge comparison: the Agent table's Knowledge task, whose trials come in Model only and Agent modes.
export const comparesModes = (mode: Mode, evaluation: Pick<DisplayEval, "pillar">) => mode === "agent" && evaluation.pillar === "knowledge";

// The task row that holds a selected task's trials.
export function selectedRow(data: BoardData, mode: Mode, evaluation: DisplayEval, trialMode?: TrialMode) {
  const row = comparesModes(mode, evaluation) && trialMode === "model-only" ? data.modelOnlyKnowledge : data.tables[mode].pillars[evaluation.pillar];
  return row.evals.find((entry) => entry.id === evaluation.id);
}

type KeyPress = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "defaultPrevented"> & { target: EventTarget | null };

// The trial an arrow key opens from the current one. Undefined past either end, with a modifier held (Alt+Left is the
// browser's Back), and while the reader types in a field.
export function trialForKey(event: KeyPress, trials: readonly Pick<Trial, "trial">[], run: number): number | undefined {
  const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  if (!step || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return undefined;
  const index = trials.findIndex((trial) => trial.trial === run);
  return index < 0 ? undefined : trials[index + step]?.trial;
}

// The part of a drawer link that needs no tasks: its mode, model row, and pillar. `tableOf` gives a mode's rows and pillars.
function readLink(query: URLSearchParams, tableOf: (mode: Mode) => Pick<Table, "agents" | "visible">) {
  const value = JSON.parse(query.get("d") ?? "null");
  // Older links name the modes internet and vanilla, and the knowledge pillar concepts or questions.
  const mode = canonicalMode(value?.mode);
  if (!value || !mode) return null;
  const named = value.pillar === undefined ? undefined : canonicalPillar(value.pillar);
  if (value.pillar !== undefined && !named) return null;
  const { agents, visible } = tableOf(mode), agent = agents.find((item) => agentKey(item) === value.agent);
  if (!agent || (named !== undefined && !visible.includes(named))) return null;
  if (value.eval !== undefined && typeof value.eval !== "string") return null;
  return { value, mode, named, agent, visible };
}

// Whether a drawer link names a mode, model row, and pillar that the page has. Its task and trial wait for the board.
export function linkMayOpen(query: URLSearchParams, { standings, bareAgents }: Pick<BoardShell, "standings" | "bareAgents">, security: boolean): boolean {
  try {
    return readLink(query, (mode) => ({ agents: mode === "model-only" ? bareAgents : standings.agents,
      visible: visibleGroups(mode).filter((pillar) => security || pillar !== "security") })) !== null;
  } catch { return false; }
}

export function decodeSelection(query: URLSearchParams, data: BoardData): Selection | null {
  try {
    const link = readLink(query, (mode) => data.tables[mode]);
    if (!link) return null;
    const { value, mode, named, agent, visible } = link;
    const id = value.eval === undefined ? undefined : taskSlug(value.eval);
    if (id !== undefined && !Object.hasOwn(data.evaluations, id)) return null;
    const evaluation = id === undefined ? undefined : data.evaluations[id];
    const group = evaluation?.pillar;
    // A link from a pillar drawer can name the task's old folder.
    const pillar = evaluation && value.eval === `${value.pillar}/${id}` ? group : named;
    // Knowledge tasks declare both agent and model-only; Agent is the primary table and Model only is the baseline.
    const runs = evaluation && (comparesModes(mode, evaluation) ? evaluation.modes.some((item) => item === "agent" || item === "model-only")
      : evaluation.modes.includes(mode));
    if (evaluation && (!visible.includes(group!) || !runs || (pillar && group !== pillar))) return null;
    const explicitMode: TrialMode | undefined = value.trialMode === "agent" || value.trialMode === "model-only" ? value.trialMode : undefined;
    if (value.trialMode !== undefined && (!explicitMode || !evaluation || !comparesModes(mode, evaluation) || value.run === undefined)) return null;
    // Older v1 Internet/Agent links to a Concepts trial had no `trialMode` and pointed at the Agent trial.
    const trialMode: TrialMode | undefined = explicitMode ?? (evaluation && value.run !== undefined && comparesModes(mode, evaluation) ? "agent" : undefined);
    if (value.run !== undefined && (!evaluation || !Number.isInteger(value.run)
      || !selectedRow(data, mode, evaluation, trialMode)?.cells[agentKey(agent)].trials.some((trial) => trial.trial === value.run))) return null;
    return { agent, mode, pillar, evaluation, fromList: value.list === true ? true : undefined, run: value.run, ...(trialMode && { trialMode }) };
  } catch { return null; }
}
