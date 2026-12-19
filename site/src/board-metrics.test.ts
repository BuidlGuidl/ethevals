import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, withoutSecurity, skillLift, type AgentPillar, type Eval, type Pillar, type Row } from "./board";

const task = (id: string, pillar: AgentPillar): Eval => ({ id, hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  title: id, pillar, topic: "tokens", answer: false, description: "", instruction: "", modes: ["agent", "skills"] });
const question = (id: string): Eval => ({ id, hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  title: id, pillar: "knowledge", topic: "solidity-evm", answer: true, description: "", instruction: "", modes: ["model-only", "agent"] });
const trial = (model: string, task_id: string, status: Row["status"], mode: Row["mode"] = "agent"): Row => ({ schema_version: 8, task_id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  skills_hash: null, model, agent: mode === "model-only" ? null : "h", effort: null, mode, trial: 1, status, checks: {}, error_kind: null, error_reason: null, limit: null,
  model_cost_usd: 0, judge_cost_usd: 0, total_tokens: 1, total_seconds: 1, working_seconds: 1, paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor", trajectory_url: null });
const tasks = (pillar: AgentPillar, count: number) => Array.from({ length: count }, (_, index) => task(`${pillar}-${index}`, pillar));
const overall = (evals: Eval[], rows: Row[], model = "m") => buildBoard(evals, rows).tables.agent.summaries[JSON.stringify([model, "h", null])].scores.overall;
// Every task in a pillar gets the same status, so the pillar score is 100% for passed and 0% for failed.
const run = (evals: Eval[], status: Partial<Record<Pillar, Row["status"]>>, model = "m") =>
  evals.filter((evaluation) => status[evaluation.pillar]).map((evaluation) => trial(model, evaluation.id, status[evaluation.pillar]!));

test("Overall weights Build, Act, Security and the Model only Knowledge score by task count, and turning off Security drops the same 16 tasks", () => {
  const questions = Array.from({ length: 25 }, (_, index) => question(`question-${index}`));
  const evals = [...questions, ...tasks("build", 9), ...tasks("act", 8), ...tasks("security", 16)];
  const board = buildBoard(evals, [
    ...run(evals, { build: "failed", act: "passed", security: "failed" }),
    ...run(evals, { build: "passed", act: "failed", security: "passed" }, "other"),
    // m's bare model passes 5 of 25 questions. Its agent passes all 25, which the board shows only in the drawer.
    ...questions.map((entry, index) => trial("m", entry.id, index < 5 ? "passed" : "failed", "model-only")),
    ...questions.map((entry) => trial("m", entry.id, "passed")),
  ]);
  const scores = (data: typeof board, mode: "agent" | "model-only") => Object.values(data.tables[mode].summaries).map((s) => [s.total, s.scores.overall]);
  // m: (9 × 0% + 8 × 100% + 16 × 0% + 25 × 20%) / 58. other has no Model only trials, so Knowledge is skipped: (9 + 16) / 33.
  assert.deepEqual(scores(board, "agent"), [[58, 13 / 58], [33, 25 / 33]]);
  assert.deepEqual(scores(withoutSecurity(board), "agent"), [[42, 13 / 42], [17, 9 / 17]]);
  assert.deepEqual(scores(withoutSecurity(board), "model-only"), [[25, 5 / 25]]);
  assert.equal(board.agentKnowledge.cells['["m","h",null]'].score, 1);
});

test("a configuration's Knowledge cell is the Model only score of its model and effort, and its Agent cells stay for the drawer", () => {
  const evals = [question("units"), task("token", "build")];
  const board = buildBoard(evals, [trial("m", "units", "passed", "model-only"), trial("m", "units", "failed"), trial("m", "token", "failed"),
    // The same model at another effort is another Model only configuration.
    { ...trial("m", "units", "failed", "model-only"), effort: "low" }]);
  assert.deepEqual(board.tables["model-only"].visible, ["knowledge"]);
  assert.deepEqual(board.tables["model-only"].pillars.knowledge.evals.map((entry) => entry.id), ["units"]);
  assert.deepEqual(board.tables["model-only"].summaries['["m",null,null]'].scores, { overall: 1, build: null, act: null, security: null, knowledge: 1 });
  assert.deepEqual(board.tables.agent.visible, ["build", "act", "security", "knowledge"]);
  assert.deepEqual(board.tables.agent.pillars.build.evals.map((entry) => entry.id), ["token"]);
  assert.deepEqual(board.tables.agent.pillars.knowledge.evals.map((entry) => entry.id), ["units"]);
  assert.equal(board.tables.agent.pillars.knowledge.cells['["m","h",null]'].score, 1);
  assert.equal(board.agentKnowledge.cells['["m","h",null]'].score, 0);
  // The unified table reuses the Model only cell directly instead of duplicating it.
  assert.equal(board.tables.agent.pillars.knowledge.evals[0].cells['["m","h",null]'],
    board.tables["model-only"].pillars.knowledge.evals[0].cells['["m",null,null]']);
  assert.deepEqual(board.tables.agent.summaries['["m","h",null]'].scores, { overall: 0.5, build: 0, act: null, security: null, knowledge: 1 });
});

test("Overall caps each pillar at 25 tasks, so 50/25/25 tasks give equal thirds", () => {
  const evals = [...tasks("security", 50), ...tasks("build", 25), ...tasks("act", 25)];
  assert.equal(overall(evals, run(evals, { security: "passed", build: "failed", act: "failed" })), 1 / 3);
  assert.equal(overall(evals, run(evals, { security: "failed", build: "passed", act: "passed" })), 2 / 3);
});

test("Overall skips a pillar without a score", () => {
  const evals = [...tasks("build", 25), ...tasks("act", 3), ...tasks("security", 3)];
  assert.equal(overall(evals, run(evals, { build: "passed", act: "failed" })), 25 / 28);
  assert.equal(overall(evals, evals.map((evaluation) => trial("m", evaluation.id, "error"))), null);
});

test("Overall weights come from the task list, not from the tasks a configuration scored", () => {
  const evals = [...tasks("build", 25), ...tasks("act", 3)];
  const errored = evals.filter((evaluation) => evaluation.pillar === "build").map((evaluation, index) =>
    trial("partial", evaluation.id, index === 0 ? "passed" : "error"));
  const rows = [...run(evals, { build: "passed", act: "failed" }), ...errored, ...run(evals, { act: "failed" }, "partial")];
  assert.equal(overall(evals, rows, "m"), 25 / 28);
  assert.equal(overall(evals, rows, "partial"), 25 / 28);
});

test("lift is the signed skills minus Agent score in percentage points", () => {
  assert.equal(skillLift(0.75, 0.5), 25);
  assert.equal(skillLift(0.25, 0.5), -25);
  assert.equal(skillLift(0.5, 0.5), 0);
  assert.equal(skillLift(null, 0.5), null);
  assert.equal(skillLift(0.5, null), null);
});

test("the board publishes summaries, costs and paired lifts for each configuration", () => {
  const evals: Eval[] = [
    { id: "a", hash: "a", instruction_hash: "a", environment_hash: "a", checks_hash: "a", title: "A", pillar: "act", topic: "tokens", answer: true, description: "Check A.", instruction: "A?", modes: ["agent", "skills"] },
    { id: "b", hash: "b", instruction_hash: "b", environment_hash: "b", checks_hash: "b", title: "B", pillar: "build", topic: "tokens", answer: false, description: "Check B.", instruction: "B?", modes: ["agent", "skills"] },
  ];
  const base: Row = { schema_version: 8, task_id: "a", task_hash: "a", instruction_hash: "a", environment_hash: "a", checks_hash: "a", skills_hash: null, model: "m", agent: "h", effort: null,
    mode: "agent", trial: 1, status: "passed", checks: {}, error_kind: null, error_reason: null, limit: null,
    model_cost_usd: 0.5, judge_cost_usd: 90, total_tokens: 100, total_seconds: 10, working_seconds: 8, paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor", trajectory_url: null };
  const board = buildBoard(evals, [base, { ...base, task_id: "b", task_hash: "b", instruction_hash: "b", environment_hash: "b", checks_hash: "b", status: "failed" },
    { ...base, mode: "skills", skills_hash: "pack" }, { ...base, mode: "skills", skills_hash: "pack", task_id: "b", task_hash: "b", instruction_hash: "b", environment_hash: "b", checks_hash: "b" }]);
  assert.deepEqual(board.tables.agent.summaries['["m","h",null]'], {
    scores: { overall: 0.5, build: 0, act: 1, security: null, knowledge: null },
    medianTokens: 100, refused: 0, defensive: 0, passed: 1, total: 2, errors: 0, missing: 0, cost: 1, tokens: 200, subscription: false,
  });
  assert.deepEqual(board.lifts['["m","h",null]'], { overall: 50, build: 100, act: 0, security: null, knowledge: null });
  assert.deepEqual(board.counts, { evals: 2, agents: 1, runs: 4 });
});

test("lift pairs tasks when skills covers a strict subset of Agent results", () => {
  const evaluation: Eval = { id: "a", hash: "a", instruction_hash: "a", environment_hash: "a", checks_hash: "a", title: "A", pillar: "act", topic: "tokens", answer: false, description: "Check A.", instruction: "A?", modes: ["agent", "skills"] };
  const evals: Eval[] = [evaluation, { ...evaluation, id: "b" }, { ...evaluation, id: "c", pillar: "build" }];
  const base: Row = { schema_version: 8, task_id: "a", task_hash: "a", instruction_hash: "a", environment_hash: "a", checks_hash: "a", skills_hash: null, model: "m", agent: "h", effort: null,
    mode: "agent", trial: 1, status: "failed", checks: {}, error_kind: null, error_reason: null, limit: null,
    model_cost_usd: 0.5, judge_cost_usd: 0, total_tokens: 100, total_seconds: 10, working_seconds: 8, paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor", trajectory_url: null };
  const agent: Row[] = [base, { ...base, task_id: "b", status: "passed" }, { ...base, task_id: "c" }];
  const board = buildBoard(evals, [...agent, { ...base, mode: "skills" }, { ...base, mode: "skills", task_id: "c", status: "passed" }]);
  assert.deepEqual(board.lifts['["m","h",null]'], { overall: 100 / 3, build: 100, act: 0, security: null, knowledge: null });
  assert.deepEqual(buildBoard(evals, agent).lifts['["m","h",null]'], { overall: null, build: null, act: null, security: null, knowledge: null });
});
