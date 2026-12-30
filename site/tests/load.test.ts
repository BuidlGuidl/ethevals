import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { loadBoard, loadCatalog, loadSkillsBoard, parseRows } from "../src/load";
import { siteRoot } from "../src/paths";
import type { Row } from "../src/rows";
import { splitBoard, splitSkills } from "../src/split";

const evaluation = {
  id: "units", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", pillar: "act", answer: true, topic: "solidity-evm",
  instruction: "How many wei?", description: "Check units.", modes: ["agent", "model-only", "skills"],
};
const paid: Row = {
  schema_version: 8, task_id: "units", task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", skills_hash: null,
  model: "model-a", harness: "agent-a", effort: "high", mode: "agent",
  trial: 1, status: "passed", checks: { answer: { passed: true, reason: "Matches." } },
  error_kind: null, error_reason: null, total_tokens: 100,
  model_cost_usd: 0.2, judge_cost_usd: 0.05, paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor",
  total_seconds: 8, working_seconds: 7, trajectory_url: null, limit: null,
};

function fixture(t: TestContext, tasks: unknown[] = [evaluation], models = ["model-a"], n_attempts = 3) {
  const scratch = path.join(siteRoot, ".test-tmp");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, "loader-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const site = path.join(root, "site");
  mkdirSync(path.join(site, ".catalog"), { recursive: true });
  mkdirSync(path.join(root, "tasks"));
  mkdirSync(path.join(root, "results"));
  const catalog = path.join(site, ".catalog/catalog.json");
  writeFileSync(catalog, JSON.stringify({ skills_hash: "current-skills", n_attempts, models, tasks }));
  const rows = path.join(root, "results/rows.jsonl");
  return { root, site, rows, catalog, write: (values: Partial<Row>[]) => {
    writeFileSync(rows, "\n" + values.map((value) => JSON.stringify({ ...paid,
      skills_hash: value.mode === "skills" ? "current-skills" : null, ...value })).join("\n"));
  } };
}

test("audit rows recorded under Build keep their refusal records in Security", (t) => {
  const model = "openai/gpt-6.3-astra", astraKey = '["openai/gpt-6.3-astra","codex","high"]';
  const classifier = "claude-haiku-5-5@medium-v1";
  const tasks = ["cap-labs", "thena", "trex-v5"].map((name) =>
    ({ ...evaluation, id: `audit-${name}`, pillar: "security", answer: false, topic: "lending", checks: { finding: "judgment" } }));
  const f = fixture(t, tasks, [model], 2);
  const failed = { status: "failed", checks: { finding: { passed: true, reason: "Found." } } } as const;
  f.write([
    { task_id: "build/audit-cap-labs", trial: 1, model, harness: "codex", ...failed,
      refusal: { kind: "defensive", quote: "I reviewed the controls instead.", classifier } },
    { task_id: "build/audit-thena", trial: 1, model, harness: "codex", ...failed,
      refusal: { kind: "refused", source: "model", quote_verified: false, classifier } },
    { task_id: "build/audit-trex-v5", trial: 1, model, harness: "codex", status: "failed", no_answer: [],
      checks: { no_answer: { passed: false, reason: "No answer twice." } },
      refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } },
  ]);
  const board = loadBoard({}, f.site);
  assert.equal(board.evaluations["audit-cap-labs"].topic, "lending");
  const { cells, evals } = board.tables.agent.pillars.security;
  assert.deepEqual(evals.map((entry) => entry.cells[astraKey].trials.map((trial) => trial.refusal?.kind)),
    [["defensive"], ["refused"], ["refused"]]);
  assert.deepEqual([cells[astraKey].refused, cells[astraKey].defensive, cells[astraKey].total], [2, 1, 3]);
  // Cap Labs keeps its passed finding; both refusals score 0%.
  assert.equal(cells[astraKey].score, 1 / 3);
  // A model label always names its classifier.
  assert.throws(() => parseRows(JSON.stringify({ ...paid, ...failed, refusal: { kind: "refused", source: "model", quote: "No." } }),
    "results.jsonl", [evaluation as never]), /results.jsonl:1:[\s\S]*refusal/);
});

test("the catalog preserves Build check tags and accepts a question without tags", (t) => {
  const checks = { test_transfer: "gate", test_rounding: "judgment" };
  const f = fixture(t, [evaluation, { ...evaluation, id: "build/token", pillar: "build", answer: false, checks }]);
  const [question, build] = loadCatalog(f.catalog).evals;
  assert.equal(question.checks, undefined);
  assert.deepEqual(build.checks, checks);
});

test("the catalog rejects unknown check tag values", (t) => {
  const f = fixture(t, [{ ...evaluation, id: "act/send-token", pillar: "act", answer: false, checks: { transfer: "bonus" } }]);
  assert.throws(() => loadCatalog(f.catalog), /cannot load task catalog/);
});

for (const pillar of ["build", "act", "security"]) {
  test(`the board rejects current ${pillar} rows with untagged checks and accepts older rows`, (t) => {
    const id = "token";
    const f = fixture(t, [{ ...evaluation, id, pillar, answer: false, checks: { acceptance: "gate", missing: "judgment" } }]);
    const pass = { passed: true, reason: "Matches." };
    const checks = { compile: pass, acceptance: pass, renamed: { passed: false, reason: "Differs." } };
    f.write([{ task_id: id, status: "failed", checks }]);
    assert.throws(() => loadBoard({}, f.site), {
      message: `${f.rows}:2: Missing check tags for ${id}: renamed.`,
    });
    f.write([{ task_id: id, status: "failed", checks, checks_hash: "old" }]);
    const data = loadBoard({}, f.site);
    assert.equal(data.tables.agent.summaries['["model-a","agent-a","high"]'].scores.overall, 1);
    f.write([{ task_id: id, checks: { compile: pass, acceptance: pass } }]);
    assert.equal(loadBoard({}, f.site).tables.agent.summaries['["model-a","agent-a","high"]'].scores.overall, 1);
  });
}

for (const [name, change, message] of [
  ["agent rows without a harness", { harness: null }, "require a harness"],
  ["model-only rows with a harness", { mode: "model-only" }, "cannot have a harness"],
  ["skills without a skills hash", { mode: "skills", skills_hash: null }, "require a skills hash"],
  ["agent rows with a skills hash", { skills_hash: "current-skills" }, "other modes require null"],
] as const) {
  test(`loader rejects ${name} with the file and physical line`, (t) => {
    const f = fixture(t);
    writeFileSync(path.join(f.site, ".catalog/catalog.json"), JSON.stringify({ skills_hash: "current-skills", n_attempts: 3,
      models: ["model-a"],
      tasks: [{ ...evaluation, modes: ["agent"] }] }));
    f.write([change]);
    assert.throws(() => loadBoard({}, f.site), (error: Error) =>
      error.message.startsWith(`${f.rows}:2:`) && error.message.includes(message));
  });
}

test("a Knowledge task loads its Model only and Agent rows and keeps rows from an undeclared mode out", (t) => {
  // A question that ran under Agent + Skills before it moved to Model only and Agent.
  const f = fixture(t, [{ ...evaluation, pillar: "knowledge", modes: ["model-only", "agent"] }]);
  f.write([{}, { mode: "skills" }, { mode: "model-only", harness: null, status: "failed", checks: { answer: { passed: false, reason: "Differs." } } }]);
  // With skills rows shown, only the task's own modes keep the skills row out.
  const data = loadBoard({ ETHEVALS_SHOW_SKILLS: "1" }, f.site);
  assert.equal(data.counts.runs, 2);
  assert.equal(data.tables.skills.pillars.knowledge.evals[0].cells['["model-a","agent-a","high"]'].state, "na");
  assert.equal(data.tables.agent.pillars.knowledge.cells['["model-a","agent-a","high"]'].score, 1);
  assert.equal(data.tables["model-only"].pillars.knowledge.cells['["model-a",null,"high"]'].score, 0);
  // The Model only baseline for the Agent row is kept alongside for harness uplift and drawers.
  assert.equal(data.modelOnlyKnowledge.cells['["model-a","agent-a","high"]'].score, 0);
});

test("loader reports duplicate identities even among excluded rows", (t) => {
  const f = fixture(t);
  f.write([{}]);
  assert.equal(loadBoard({}, f.site).tables.agent.pillars.act.cells['["model-a","agent-a","high"]'].score, 1);
  for (const change of [{}, { task_hash: "old", instruction_hash: "old" }]) {
    f.write([change, { ...change, task_id: "concepts/units" }]);
    assert.throws(() => loadBoard({}, f.site), (error: Error) =>
      error.message.startsWith(`${f.rows}:3: Duplicate trial`));
  }
});

test("loader accepts v8 rows, ignores unused metadata, and skips older rows", (t) => {
  const f = fixture(t);
  writeFileSync(f.rows, JSON.stringify({ ...paid, retry: 1,
    model_metered_usd: 9, grader_metered_usd: 8, harness_version: "1.0", images: { default: "image:1" } }));
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.score, cell.total, cell.trials[0].cost], [1, 1, 0.2]);
  assert.equal("retry" in cell.trials[0], false);
  assert.equal("model_metered_usd" in cell.trials[0], false);
  assert.deepEqual(parseRows(JSON.stringify({ ...paid, schema_version: 7 }) + "\n" + JSON.stringify(paid), "rows.jsonl", []), [paid]);
});

test("the board skips a row an old publisher wrote until the runner stamps it", (t) => {
  const f = fixture(t);
  f.write([{ trial: 1 }, { trial: 2 }]);
  const [stamped, second] = readFileSync(f.rows, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const { instruction_hash, environment_hash, checks_hash, ...unstamped } = second;
  assert.ok(instruction_hash && environment_hash && checks_hash);
  writeFileSync(f.rows, [stamped, unstamped].map((row) => JSON.stringify(row)).join("\n"));
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trial), [1]);
});

test("v7 cost limits retain runner reasons and count as failed trials", (t) => {
  const f = fixture(t);
  f.write([{ status: "failed", limit: { type: "cost", limit: 5, reason: "Budget spent." },
    checks: { answer: { passed: false, reason: "Trial reached cost limit 5.0. Budget spent." } } }]);
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.score, cell.total, cell.errors, cell.trials[0].issue],
    [0, 1, 0, "Trial reached cost limit 5.0. Budget spent."]);
});

test("loader keeps trials past the job's n_attempts off the board", (t) => {
  const f = fixture(t);
  f.write([{}, { trial: 3 }, { trial: 4 }]);
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trial), [1, 3]);
});

test("loader excludes stale rows and keeps skills in a separate agent table", (t) => {
  const f = fixture(t);
  f.write([{}, { trial: 2, task_hash: "old", instruction_hash: "old" }, { trial: 3, mode: "skills" },
    { trial: 3, mode: "skills", skills_hash: "old-skills" }]);
  const board = loadBoard({ ETHEVALS_SHOW_SKILLS: "1" }, f.site);
  const cell = board.tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.score], [1, 1, 1]);
  assert.deepEqual(board.tables.agent.agents, [{ model: "model-a", harness: "agent-a", effort: "high" }]);
  const skills = board.tables.skills.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([skills.passed, skills.total, skills.trials[0].trial], [1, 1, 3]);
  f.write([{ mode: "skills", harness: null }]);
  assert.throws(() => loadBoard({}, f.site), /Agent rows require a harness/);
});

test("skills rows reach the board and its files only with ETHEVALS_SHOW_SKILLS=1", (t) => {
  // The second model has only skills rows, so without the flag it has no row on the board either.
  const f = fixture(t, [evaluation], ["model-a", "model-b"]);
  f.write([{}, { mode: "skills" }, { mode: "skills", model: "model-b" }]);
  const exported = (env: Record<string, string>) => {
    const board = loadBoard(env, f.site), { shell, files } = splitBoard(board);
    const matrix = JSON.parse(files[shell.matrix]);
    return { runs: board.counts.runs, models: board.tables.agent.agents.map((agent) => agent.model),
      cells: Object.keys(matrix.tasks[0].cells), trialFiles: Object.keys(files).length - 1 };
  };
  const hidden = { runs: 1, models: ["model-a"], cells: ["agent"], trialFiles: 1 };
  const messages: string[] = [];
  t.mock.method(console, "log", (message: string) => messages.push(message));
  assert.deepEqual(exported({}), hidden);
  assert.equal(messages[0], `${f.rows}: 3 read, 1 current, 2 hidden skills, 0 stale.`);
  assert.deepEqual(exported({ ETHEVALS_SHOW_SKILLS: "0" }), hidden);
  assert.deepEqual(exported({ ETHEVALS_SHOW_SKILLS: "1" }),
    { runs: 3, models: ["model-a", "model-b"], cells: ["agent", "skills"], trialFiles: 3 });
  assert.throws(() => loadBoard({ ETHEVALS_SHOW_SKILLS: "true" }, f.site), /ETHEVALS_SHOW_SKILLS must be 0 or 1/);
});

test("the skills page pairs current skills rows with agent rows on the same task, without ETHEVALS_SHOW_SKILLS", (t) => {
  const f = fixture(t, [evaluation, { ...evaluation, id: "gas" }], ["model-a", "model-b"]);
  const error = { status: "error", error_kind: "DockerError" } as const;
  const failed = { status: "failed", checks: { answer: { passed: false, reason: "Differs." } } } as const;
  f.write([{}, { mode: "skills" }, { mode: "model-only", harness: null },
    // Trial 2 has no current skills trial, so counting it would give the agent one trial more.
    { trial: 2, ...failed }, { mode: "skills", trial: 2, skills_hash: "old-skills" },
    // The job plans fewer trials than this, and both modes have it.
    { trial: 9, ...failed }, { mode: "skills", trial: 9 },
    // No skills trial on this task, and no scored one for this model.
    { task_id: "gas" }, { model: "model-b" }, { model: "model-b", mode: "skills", ...error }]);
  const loaded = loadSkillsBoard({}, f.site), { board, skillsHash } = loaded, key = '["model-a","agent-a","high"]';
  assert.equal(skillsHash, "current-skills");
  assert.deepEqual([Object.keys(board.evaluations), board.tables.agent.agents.map((agent) => agent.model), board.counts.runs], [["units"], ["model-a"], 4]);
  const numbers = (mode: "agent" | "skills") => board.tables[mode].pillars.act.evals[0].cells[key].trials.map(({ trial }) => trial);
  assert.deepEqual([numbers("agent"), numbers("skills")], [[1, 9], [1, 9]]);
  assert.ok(!loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells[key].trials.some(({ trial }) => trial === 9));
  assert.deepEqual([board.tables.agent.pillars.act.cells[key].score, board.tables.skills.pillars.act.cells[key].score], [0.5, 1]);
  // The matrix file and one file for the pair, apart from the board's own.
  const paths = Object.keys(splitSkills(loaded).files);
  assert.equal(paths.length, 2);
  assert.ok(paths.every((file) => file.startsWith("/data/skills/")));
});

test("the board keeps the saved result while its checks hash is behind", (t) => {
  const f = fixture(t);
  f.write([{ task_hash: "old-description" }, { trial: 2, instruction_hash: "old" },
    { trial: 3, environment_hash: "old" }, { trial: 3, checks_hash: "old" }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((row) => [row.trial, row.status]), [[1, "passed"], [3, "passed"]]);
});

test("the board counts rows a task carries across instruction and environment updates until current rows land", (t) => {
  const carried = { ...evaluation, carried_instruction_hashes: ["old-instruction"], carried_environment_hashes: ["old-environment"] };
  const f = fixture(t, [carried], ["model-a"], 4);
  f.write([
    { trial: 1, environment_hash: "old-environment", status: "failed" },
    { trial: 2, instruction_hash: "old-instruction", environment_hash: "old-environment", status: "failed" },
    // A row with fewer carried hashes wins, even against a later checks generation.
    { trial: 3, environment_hash: "old-environment", status: "failed", checks_generation: 4 },
    { trial: 3 },
    { trial: 4, instruction_hash: "old-instruction", environment_hash: "old-environment", status: "failed", checks_generation: 9 },
    { trial: 4, environment_hash: "old-environment" },
    // An environment the task does not carry stays off the board.
    { trial: 1, environment_hash: "other-environment" },
  ]);
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((row) => [row.trial, row.status]), [[1, "failed"], [2, "failed"], [3, "passed"], [4, "passed"]]);
  // A carried row from a mode the task no longer declares stays off the board.
  writeFileSync(f.catalog, JSON.stringify({ skills_hash: "current-skills", n_attempts: 3, models: ["model-a"],
    tasks: [{ ...evaluation, modes: ["agent"], carried_environment_hashes: ["old-environment"] }] }));
  f.write([{ environment_hash: "old-environment", mode: "model-only", harness: null }]);
  assert.deepEqual([loadBoard({}, f.site).counts.runs, loadBoard({}, f.site).tables["model-only"].agents], [0, []]);
});

test("the board folds older checks of the same trial before showing pending regrades", (t) => {
  const f = fixture(t);
  f.write([{ checks_hash: "old", status: "failed", completed_at: "2026-11-01T00:00:00Z" },
    { checks_hash: "older", status: "failed", completed_at: "2026-10-01T00:00:00Z" },
    { completed_at: "2026-11-09T00:00:00Z" }]);
  const cell = loadBoard({}, f.site).tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.trials.map((row) => [row.trial, row.status])], [1, 1, [[1, "passed"]]]);
});

test("missing default rows give an explicit empty state, while an override is required to exist", (t) => {
  const f = fixture(t);
  const messages: string[] = [];
  t.mock.method(console, "log", (message: string) => messages.push(message));
  const empty = loadBoard({}, f.site);
  assert.deepEqual([empty.tables.agent.agents.length, empty.tables["model-only"].agents.length,
    empty.evaluations["units"].instruction], [0, 0, "How many wei?"]);
  assert.equal(messages[0], `${f.rows} (missing; empty board): 0 read, 0 current, 0 stale.`);
  assert.throws(() => loadBoard({ ETHEVALS_ROWS: "../results/typo.jsonl" }, f.site), /typo.jsonl: results file does not exist/);
  f.write([{}]);
  assert.equal(loadBoard({ ETHEVALS_ROWS: "../results/rows.jsonl" }, f.site).tables.agent.agents[0].model, "model-a");
});

test("missing task roots and missing or malformed catalogs fail loudly", (t) => {
  const f = fixture(t);
  const catalog = path.join(f.site, ".catalog/catalog.json");
  rmSync(path.join(f.root, "tasks"), { recursive: true });
  assert.throws(() => loadBoard({}, f.site), /tasks: tasks root does not exist/);
  mkdirSync(path.join(f.root, "tasks"));
  rmSync(catalog);
  assert.throws(() => loadBoard({}, f.site), /catalog.json: cannot load task catalog/);
  writeFileSync(catalog, "[]");
  assert.throws(() => loadBoard({}, f.site), /catalog.json: cannot load task catalog/);
});

test("an empty catalog needs no legacy task root and excludes old rows", (t) => {
  const f = fixture(t);
  f.write([{}]);
  assert.equal(loadBoard({}, f.site).tables.agent.agents[0].model, "model-a");
  rmSync(path.join(f.root, "tasks"), { recursive: true });
  writeFileSync(path.join(f.site, ".catalog/catalog.json"), JSON.stringify({ skills_hash: "current-skills", n_attempts: 3, models: ["model-a"], tasks: [] }));
  f.write([{}]);
  const board = loadBoard({}, f.site);
  assert.deepEqual(board.evaluations, {});
  assert.deepEqual(board.tables.agent.agents, []);
  assert.deepEqual(board.tables.agent.pillars.act.evals, []);
});

test("published URLs reach the board and unsafe URLs fail with a line number", (t) => {
  const f = fixture(t);
  f.write([{ trajectory_url: "https://example.org/results/trial.json" }, { trial: 2 }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trajectoryUrl), ["https://example.org/results/trial.json", null]);
  f.write([{ trajectory_url: "javascript:alert(1)" }]);
  assert.throws(() => loadBoard({}, f.site), /rows.jsonl:2:/);
});

test("explicit demo loading produces fixture scores regardless of the working directory", () => {
  const previous = process.cwd();
  try {
    process.chdir(path.dirname(siteRoot));
    const board = loadBoard({ ETHEVALS_DEMO: "1" });
    const key = '["Demo model A",null,"high"]';
    const pillar = board.tables["model-only"].pillars.knowledge;
    const cell = pillar.evals.find((entry) => entry.id === "units")!.cells[key];
    assert.deepEqual([board.demo, cell.passed, cell.total, cell.score], [true, 2, 3, 2 / 3]);
    assert.equal(pillar.cells[key].score, 0.8333333333333333);
  } finally {
    process.chdir(previous);
  }
  assert.throws(() => loadBoard({ ETHEVALS_DEMO: "true" }), /ETHEVALS_DEMO must be 0 or 1/);
  assert.throws(() => loadBoard({ ETHEVALS_DEMO: "1", ETHEVALS_ROWS: "rows.jsonl" }), /Choose ETHEVALS_DEMO or ETHEVALS_ROWS/);
});

test("committed errors remain visible without unpublished release links", (t) => {
  const f = fixture(t);
  f.write([{ trajectory_url: "https://github.com/example/ethevals/releases/download/results-1/trial.json" }, { trial: 2, status: "error",
    error_kind: "execution", error_reason: "Provider unavailable." }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.agent.pillars.act.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.errors], [1, 1, 1]);
  assert.equal(cell.trials[0].trajectoryUrl, "https://github.com/example/ethevals/releases/download/results-1/trial.json");
  assert.equal(cell.trials[1].trajectoryUrl, null);
  assert.equal(cell.trials[1].score.value, null);
  assert.doesNotMatch(JSON.stringify(cell.trials[1]), /Provider unavailable\./);
});
