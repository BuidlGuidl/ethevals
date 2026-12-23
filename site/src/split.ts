import { createHash } from "node:crypto";
import { agentKey, modes, type BoardData, type EvalCell, type Mode, type Trial, type TrialDetail } from "./board";
import { cellAt, matrixPath, payers, statuses, trialDetailPath, type MatrixFile, type PackedCell, type PackedExtra, type PackedTrial, type StoredTrialDetail, type TaskDetail } from "./payload";
import { comparesModes } from "./selection";
import { boardShell, type BoardShell } from "./standings";

// Splits the board at build time into what the pages carry and the files they fetch (src/payload.ts). Runs on the server only.

const detailKeys = ["checks", "error_kind", "limit", "no_answer", "cost_source", "issue", "trajectoryUrl"] as const satisfies readonly (keyof TrialDetail)[];

function packTrial(trial: Trial): PackedTrial {
  const { score, rerouted_to } = trial, counted = score.value === null ? { passed: 0, total: 0, stop: null } : score;
  let refusal = trial.refusal;
  if (refusal && (refusal.kind === "defensive" || refusal.source === "model")) { refusal = { ...refusal }; delete refusal.reason; delete refusal.quote; }
  const extra: PackedExtra = { ...(counted.stop && { stop: counted.stop }), ...(refusal && { refusal }), ...(rerouted_to && { rerouted_to }) };
  // Times show one decimal everywhere, and the rest would add an eighth to the file.
  const seconds = trial.total_seconds === null ? null : Number(trial.total_seconds.toFixed(1));
  const packed: PackedTrial = [trial.trial, statuses.indexOf(trial.status), payers.indexOf(trial.paid_by), seconds, trial.cost, trial.tokens,
    score.value, counted.passed, counted.total];
  if (Object.keys(extra).length) packed.push(extra);
  return packed;
}

const trialDetail = (trial: Trial): StoredTrialDetail => ({
  ...Object.fromEntries(detailKeys.filter((key) => trial[key] !== undefined).map((key) => [key, trial[key]])) as TrialDetail,
  ...(trial.refusal && { refusal: trial.refusal }),
});
const cellDetails = (cell: EvalCell) => Object.fromEntries(cell.trials.map((trial) => [trial.trial, trialDetail(trial)]));

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 10);

// The page's part, and the text of each file by its path.
export function splitBoard(data: BoardData): { shell: BoardShell; files: Record<string, string> } {
  const files: Record<string, string> = {};
  const agents = data.tables.agent.agents, bareAgents = data.tables["model-only"].agents;
  const baselines = new Map(data.modelOnlyKnowledge.evals.map((entry) => [entry.id, entry.cells]));

  const tasks = Object.values(data.evaluations).map((evaluation) => {
    const cells: Partial<Record<Mode, (PackedCell | null)[]>> = {};
    for (const mode of modes) {
      if (!evaluation.modes.includes(mode)) continue;
      const row = data.tables[mode].agents.map((agent, index): PackedCell | null => {
        const key = agentKey(agent), cell = cellAt(data, { mode, id: evaluation.id, key })!;
        const baseline = comparesModes(mode, evaluation) ? baselines.get(evaluation.id)![key] : undefined;
        if (!cell.trials.length && !baseline?.trials.length) return null;
        const detail: TaskDetail = { trials: { [mode]: cellDetails(cell), ...(baseline && { "model-only": cellDetails(baseline) }) } };
        const text = JSON.stringify(detail), hash = hashOf(text);
        files[trialDetailPath(evaluation.id, mode === "model-only" ? agents.length + index : index, hash)] = text;
        return [hash, ...cell.trials.map(packTrial)];
      });
      // Agent + Skills has no trials yet.
      if (row.some((cell) => cell !== null)) cells[mode] = row;
    }
    return { ...evaluation, cells };
  });

  const matrix: MatrixFile = { demo: data.demo, attempts: data.attempts, agents, bareAgents, tasks };
  const text = JSON.stringify(matrix), path = matrixPath(hashOf(text));
  files[path] = text;
  return { shell: { ...boardShell(data), matrix: path }, files };
}
