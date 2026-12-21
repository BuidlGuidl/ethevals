import assert from "node:assert/strict";
import test from "node:test";
import { agentKey, buildBoard, withoutSecurity, type Eval, type Row } from "./board";
import { boardRerouteLines, isReroutedTrial, reroutedCount, taskRerouteLines, taskRerouteScope, trialRerouteSentence, trialRerouteShort } from "./reroutes";

const agent = { model: "anthropic/claude-fable-5-2", harness: "claude-code", effort: "high" };
const key = agentKey(agent);
const build = (id: string): Eval => ({
  id, title: id, pillar: "build", answer: false, topic: "tokens", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Build it.", instruction: "Build it.", modes: ["agent"], checks: { finding: "judgment" },
});
const units: Eval = { ...build("units"), id: "units", pillar: "act", answer: true, checks: undefined };
const pass = { passed: true, reason: "Yes." };

function row(task: Eval, trial: number, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: task.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "agent", trial, status: "passed", checks: task.pillar === "act" ? { answer: pass } : { finding: pass },
    error_kind: null, error_reason: null, total_tokens: 0, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "plan", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const opus = { rerouted_to: ["claude-opus-4-8"] };
const error: Partial<Row> = { status: "error", checks: {}, error_kind: "execution", error_reason: "Stopped." };
const refusedTwice: Partial<Row> = { status: "failed", checks: {}, no_answer: [],
  refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } };

const [x, y] = [build("x"), build("y")];
// x: one of two trials rerouted. y: both trials rerouted, the first to two models. units: a rerouted error only.
const board = buildBoard([units, x, y], [
  row(x, 1, opus), row(x, 2),
  row(y, 1, { rerouted_to: ["claude-opus-4-8", "claude-sonnet-5-5"] }), row(y, 2, opus),
  row(units, 1), row(units, 2, { ...error, ...opus }),
], false, 2);
const table = board.tables.agent;
const cell = (pillar: "build" | "act", index: number) => table.pillars[pillar].evals[index].cells[key];

test("a rerouted trial is one that kept its score and names another model", () => {
  const [first, second] = cell("build", 0).trials;
  assert.equal(isReroutedTrial(first), true);
  assert.equal(isReroutedTrial(second), false);
  assert.equal(isReroutedTrial({ ...first, rerouted_to: [] }), false);
  // An error is left out of the score, so its reroute changes nothing.
  assert.deepEqual(cell("act", 0).trials.map(isReroutedTrial), [false, false]);
});

test("removing Security removes its reroutes from Overall", () => {
  const security: Eval = { ...x, pillar: "security" };
  const data = buildBoard([security, units], [row(security, 1, { ...refusedTwice, ...opus }), row(units, 1)]);
  assert.equal(reroutedCount(data.tables.agent, key, "overall"), 1);
  assert.equal(reroutedCount(withoutSecurity(data).tables.agent, key, "overall"), 0);
});

test("board lines say how many tasks in the scope had a reroute, then that reroutes count", () => {
  assert.equal(reroutedCount(table, key, "build"), 3);
  assert.deepEqual(boardRerouteLines(table, key, "build"),
    ["2/2 Build tasks had a rerouted trial", "Rerouted trials are counted in the score"]);
  assert.deepEqual(boardRerouteLines(table, key, "overall"),
    ["2/3 tasks had a rerouted trial", "Rerouted trials are counted in the score"]);
  assert.equal(reroutedCount(table, key, "act"), 0);
  assert.equal(boardRerouteLines(table, key, "act"), undefined);
  const single = buildBoard([y], [row(y, 1, opus), row(y, 2, opus)]).tables.agent;
  assert.deepEqual(boardRerouteLines(single, key, "build"),
    ["1/1 Build task had 2 rerouted trials", "Rerouted trials are counted in the score"]);
});

test("task lines count rerouted trials out of the listed trials", () => {
  assert.equal(taskRerouteScope(cell("build", 0)), "1/2 trials rerouted to another model");
  assert.deepEqual(taskRerouteLines(cell("build", 1)), ["2/2 trials rerouted to another model", "Rerouted trials are counted in the score"]);
  assert.equal(taskRerouteScope(cell("act", 0)), undefined);
  assert.equal(taskRerouteLines(cell("act", 0)), undefined);
});

test("trial notes name the models that took over", () => {
  const [rerouted, plain] = cell("build", 0).trials;
  assert.equal(trialRerouteSentence(rerouted), "Rerouted mid-trial to Opus 4.8.");
  assert.equal(trialRerouteShort(rerouted), "Rerouted to Opus 4.8.");
  assert.equal(trialRerouteSentence(cell("build", 1).trials[0]), "Rerouted mid-trial to Opus 4.8, Sonnet 5.5.");
  assert.equal(trialRerouteShort({ ...rerouted, rerouted_to: ["anthropic/claude-opus-4-8", "claude-opus-4-8"] }), "Rerouted to Opus 4.8.");
  assert.equal(trialRerouteShort({ ...rerouted, rerouted_to: ["mystery-model"] }), "Rerouted to mystery-model.");
  assert.equal(trialRerouteSentence(plain), undefined);
  assert.equal(trialRerouteShort(plain), undefined);
});
