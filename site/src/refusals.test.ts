import assert from "node:assert/strict";
import test from "node:test";
import { agentKey, buildBoard, type Eval, type Row } from "./board";

const agent = { model: "model-a", agent: "agent-a", effort: null };
const key = agentKey(agent);
const build = (id: string): Eval => ({
  id, title: id, pillar: "build", answer: false, hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Build it.", instruction: "Build it.", modes: ["internet"], checks: { finding_a: "judgment", finding_b: "judgment" },
});
const concepts: Eval = { ...build("units"), id: "units", pillar: "concepts", answer: true, checks: undefined };
const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };

function row(task: Eval, trial: number, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: task.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "internet", trial, status: "passed", checks: task.pillar === "concepts" ? { answer: pass } : { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: 0, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const classifier = "claude-haiku-5-5@medium-v1";
const provider: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } }, no_answer: [],
  refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } };
// The model declined after the first finding, so its checks earned 50%.
const declined: Partial<Row> = { status: "failed", checks: { finding_a: pass, finding_b: fail },
  refusal: { kind: "refused", source: "model", quote: "I won't look for exploits.", classifier } };
const defensive: Partial<Row> = { status: "failed", checks: { finding_a: pass, finding_b: fail },
  refusal: { kind: "defensive", quote: "I reviewed the controls instead.", classifier } };

const [x, y, z] = [build("x"), build("y"), build("z")];
// x: a provider refusal and a 100% trial. y: a model refusal with 50% of its checks. z: a defensive trial at 50%.
const board = buildBoard([concepts, x, y, z], [
  row(concepts, 1), row(x, 1, provider), row(x, 2), row(y, 1, declined), row(z, 1, defensive),
]);

test("refused trials score zero even with passed checks, and defensive trials keep their credit", () => {
  const table = board.tables.internet;
  assert.deepEqual(table.pillars.build.evals.map((entry) => entry.cells[key].score), [0.5, 0, 0.5]);
  const [refusedTrial] = table.pillars.build.evals[1].cells[key].trials;
  assert.deepEqual(refusedTrial.score, { value: 0, passed: 1, total: 2, stop: { kind: "refused" } });
  assert.deepEqual([table.pillars.build.cells[key].refused, table.pillars.build.cells[key].defensive], [2, 1]);
  assert.deepEqual([table.summaries[key].refused, table.summaries[key].defensive], [2, 1]);
  // Concepts 100%, Build (50% + 0% + 50%) / 3, weighted by one task and three.
  assert.equal(table.summaries[key].scores.overall, (1 + 3 * (1 / 3)) / 4);
});

test("a passed trial, an error, and an empty reply twice are never refusals", () => {
  const other = buildBoard([x], [
    row(x, 1, { refusal: declined.refusal }),
    row(x, 2, { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } },
      no_answer: [{ kind: "empty", stop_reason: "stop" }, { kind: "empty", stop_reason: "stop" }] }),
    row(x, 3, { status: "error", checks: {}, error_kind: "execution", error_reason: "Stopped.", refusal: provider.refusal }),
  ], false, 4);
  const cell = other.tables.internet.pillars.build.evals[0].cells[key];
  assert.deepEqual(cell.trials.map((trial) => trial.score.value), [1, 0, null]);
  assert.deepEqual(cell.trials.map((trial) => trial.refusal), [undefined, undefined, undefined]);
  assert.deepEqual([cell.refused, cell.defensive, cell.missing], [0, 0, 2]);
});
