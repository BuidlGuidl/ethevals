import assert from "node:assert/strict";
import test from "node:test";
import { matrixTip } from "../components/matrix-tooltip";
import { peers } from "../components/scores";
import { agentKey, buildBoard, type Eval, type Row } from "../src/board";

// The matrix's one shared tooltip works out its text when it opens, so no rendered page holds it.

const question: Eval = { id: "gas", title: "Gas", pillar: "knowledge", answer: true, topic: "solidity-evm", hash: "h", instruction_hash: "h",
  environment_hash: "h", checks_hash: "h", description: "Gas.", instruction: "Gas?", modes: ["agent", "model-only"] };
const agent = { model: "model-a", harness: "agent-a", effort: null };
const row = (trial: number, overrides: Partial<Row> = {}): Row => ({
  ...agent, schema_version: 8, task_id: "gas", task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h", skills_hash: null,
  mode: "agent", trial, status: "passed", checks: { answer: { passed: true, reason: "Yes." } }, error_kind: null, error_reason: null,
  total_tokens: 1, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor",
  total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
});
const failed: Partial<Row> = { status: "failed", checks: { answer: { passed: false, reason: "No." } } };
const cells = (rows: Row[], attempts = 0) => {
  const data = buildBoard([question], rows, false, attempts), key = agentKey(agent);
  return { cell: data.tables.agent.pillars.knowledge.evals[0].cells[key], baseline: data.modelOnlyKnowledge.evals[0].cells[key] };
};

test("a score's tooltip gives its standing, each trial, and its Model only baseline", () => {
  const { cell, baseline } = cells([row(1), row(2, failed), row(1, { ...failed, mode: "model-only", harness: null })]);
  assert.deepEqual(matrixTip("score", cell, peers([0.5, 0.75]), baseline), {
    text: "25pp behind best (75%)\nTrial 1 · 100% · 1/1 passed\nTrial 2 · 0% · 0/1 passed", extra: "Model only: 0% (+50pp harness uplift)",
  });
  // A task without a baseline score, or outside Knowledge, has no baseline line.
  assert.equal(matrixTip("score", cell, peers([0.5]), undefined).extra, undefined);
});

test("each corner icon's tooltip explains its own trials, and a crowded corner moves the reroute into the score's", () => {
  const refused: Partial<Row> = { ...failed, refusal: { kind: "refused", source: "model", classifier: "c" } };
  const defensive: Partial<Row> = { ...failed, refusal: { kind: "defensive", classifier: "c" } };
  const rerouted = { rerouted_to: ["model-z"] };
  const pair = cells([row(1, refused), row(2, rerouted)]).cell;
  assert.deepEqual(matrixTip("refusal", pair, peers([0.5])), { bullets: ["1 refused (model)"], kind: "refusal" });
  assert.deepEqual(matrixTip("reroute", pair, peers([0.5])),
    { bullets: ["1/2 trials rerouted to another model", "Rerouted trials are counted in the score"], kind: "reroute" });
  assert.equal(matrixTip("score", pair, peers([0.5])).text, "Best on this task\nTrial 1 · 0% · Refused (model)\nTrial 2 · 100% · 1/1 passed · Rerouted to model-z");
  // Four planned trials, two saved: two have no score.
  const crowded = cells([row(1, defensive), row(2, rerouted)], 4).cell;
  assert.deepEqual(matrixTip("defensive", crowded, peers([0.5])), { bullets: ["1 defensive"], kind: "defensive" });
  assert.deepEqual(matrixTip("unscored", crowded, peers([0.5])), { text: "2 trials have no score yet." });
  assert.match(String(matrixTip("score", crowded, peers([0.5])).text),
    /\n1\/2 trials rerouted to another model\. Rerouted trials are counted in the score\.$/);
});
