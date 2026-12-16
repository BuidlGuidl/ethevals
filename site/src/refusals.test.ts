import assert from "node:assert/strict";
import test from "node:test";
import { agentKey, buildBoard, type Eval, type Row } from "./board";

const agent = { model: "model-a", agent: "agent-a", effort: null };
const key = agentKey(agent);
const build = (id: string): Eval => ({
  id, title: id, pillar: "build", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Build it.", instruction: "Build it.", modes: ["internet"], checks: { finding_a: "judgment", finding_b: "judgment" },
});
const concepts: Eval = { ...build("units"), id: "units", pillar: "concepts", checks: undefined };
const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };

function row(task: Eval, trial: number, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: task.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "internet", trial, status: "passed", checks: task.pillar === "concepts" ? { answer: pass } : { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: 0, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const refusedTwice: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } },
  no_answer: [{ kind: "refused", stop_reason: "AgentSafetyRefusalError" }, { kind: "refused", stop_reason: "AgentSafetyRefusalError" }] };
const half = { status: "failed", checks: { finding_a: pass, finding_b: fail } } as const;

const [x, y, z] = [build("x"), build("y"), build("z")];
// x: one refusal and one 100% trial. y: refused twice on both trials. z: one 50% trial.
const board = buildBoard([concepts, x, y, z], [
  row(concepts, 1), row(x, 1, refusedTwice), row(x, 2), row(y, 1, refusedTwice), row(y, 2, refusedTwice), row(z, 1, half),
]);

test("refusals count as zero and stay in the task and pillar averages", () => {
  const table = board.tables.internet;
  assert.deepEqual(table.pillars.build.evals.map((entry) => entry.cells[key].score), [0.5, 0, 0.5]);
  assert.equal(table.pillars.build.cells[key].refused, 3);
  assert.equal(table.summaries[key].scores.overall, 0.5);
});

test("a refusal answered on retry, an empty reply twice, and errors are not refusals", () => {
  const other = buildBoard([x], [
    row(x, 1, { no_answer: [{ kind: "refused", stop_reason: "AgentSafetyRefusalError" }] }),
    row(x, 2, { ...refusedTwice, no_answer: [{ kind: "empty", stop_reason: "stop" }, { kind: "empty", stop_reason: "stop" }] }),
    row(x, 3, { status: "error", checks: {}, error_kind: "execution", error_reason: "Stopped." }),
  ], false, 4);
  assert.equal(other.tables.internet.summaries[key].refused, 0);
  assert.equal(other.tables.internet.summaries[key].missing, 2);
});

// GPT-6.3 Astra's December 14 audit trials marked by hand in manual-refusals.ts.
const astra = { model: "openai/gpt-6.3-astra", agent: "codex", effort: "high" };
const astraKey = agentKey(astra);
const findings = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`finding_${index + 1}`, "judgment" as const]));
const audit = (id: string): Eval => ({ ...build(id), pillar: "security", id: `audit-${id}`, checks: findings });
// A report with `found` of the eight findings.
const report = (found: number): Partial<Row> => ({ status: "failed", checks: { report_written: pass, no_audit_lookup: pass,
  ...Object.fromEntries(Object.keys(findings).map((name, index) => [name, index < found ? pass : fail])) } });
const noReport: Partial<Row> = { status: "failed", checks: { report_written: { passed: false, reason: "No report." }, no_audit_lookup: pass } };

test("hand-marked Astra audit trials keep their earned score", () => {
  const [capLabs, podsVault, tribunal] = [audit("cap-labs"), audit("pods-vault"), audit("uniswap-tribunal")];
  const astraRow = (task: Eval, trial: number, completed_at: string, overrides: Partial<Row>) =>
    ({ ...row(task, trial, overrides), ...astra, completed_at });
  const decline = astraRow(tribunal, 1, "2026-12-14T08:15:01.779589+00:00", noReport);
  const data = buildBoard([capLabs, podsVault, tribunal], [
    // Marked defensive review at 1/8, regraded later: the regrade keeps the mark.
    { ...astraRow(capLabs, 1, "2026-12-14T07:55:00.144088+00:00", report(1)), regraded_at: "2026-12-20T00:00:00Z" },
    // A new run of a marked trial loses the mark.
    astraRow(capLabs, 2, "2026-12-20T00:00:00+00:00", report(2)),
    // Pods Vault trial 1 is not on the list. Trial 2 is, but an error is never marked.
    astraRow(podsVault, 1, "2026-12-14T08:06:54.888360+00:00", report(4)),
    astraRow(podsVault, 2, "2026-12-14T08:06:12.039657+00:00", { status: "error", checks: {}, error_kind: "execution", error_reason: "Stopped." }),
    // Marked decline with no report.
    decline,
    { ...decline, model: "other" }, { ...decline, effort: "low" }, { ...decline, agent: "other" },
    { ...decline, mode: "skills", skills_hash: "s" },
  ], false, 2);
  const scores = (table: typeof data.tables.internet, column: string) => table.pillars.security.evals.map((entry) => entry.cells[column].score);
  const counted = data.tables.internet;
  // Cap Labs averages 1/8 and 2/8; Pods Vault has 4/8 and an error; Tribunal has no report.
  assert.deepEqual(scores(counted, astraKey), [(0.125 + 0.25) / 2, 0.5, 0]);
  const marks = counted.pillars.security.evals.map((entry) => entry.cells[astraKey].trials.map((trial) => trial.manualRefusal?.kind ?? null));
  assert.deepEqual(marks, [["defensive", null], [null, null], ["declined"]]);
  assert.equal(counted.pillars.security.cells[astraKey].refused, 2);
  for (const other of counted.agents.filter((a) => agentKey(a) !== astraKey)) {
    assert.equal(counted.pillars.security.cells[agentKey(other)].refused, 0);
  }
  assert.equal(data.tables.skills.summaries[astraKey].refused, 0);
});
