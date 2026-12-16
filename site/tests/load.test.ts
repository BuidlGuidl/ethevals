import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { loadBoard, loadCatalog, parseRows } from "../src/load";
import { siteRoot } from "../src/paths";
import type { Row } from "../src/rows";

const evaluation = {
  id: "units", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", pillar: "concepts",
  instruction: "How many wei?", description: "Check units.", modes: ["internet", "vanilla", "skills"],
};
const paid: Row = {
  schema_version: 8, task_id: "units", task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", skills_hash: null,
  model: "model-a", agent: "agent-a", effort: "high", mode: "internet",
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
  writeFileSync(catalog, JSON.stringify({ skills_hash: "current-pack", n_attempts, models, tasks }));
  const rows = path.join(root, "results/rows.jsonl");
  return { root, site, rows, catalog, write: (values: Partial<Row>[]) => {
    writeFileSync(rows, "\n" + values.map((value) => JSON.stringify({ ...paid,
      skills_hash: value.mode === "skills" ? "current-pack" : null, ...value })).join("\n"));
  } };
}

test("the 32 Astra trials recorded under Build keep all 29 manual marks in Security", (t) => {
  // Completion times of trials 1 and 2 on December 14, 2026. Later reruns can replace the public rows.
  const times = [
    ["1inch-swapvm", "07:48:36.168148", "07:49:25.429057"],
    ["automata-dcap", "07:49:00.233863", "07:49:38.026190"],
    ["balancer-v3-vault", "07:48:58.059321", "07:54:06.052283"],
    ["broadcaster-provers", "07:55:46.764812", "07:56:58.170982"],
    ["cap-labs", "07:55:00.144088", "07:54:06.724093"],
    ["confidential-contracts", "07:59:50.898642", "07:57:48.630146"],
    ["intuition", "08:00:33.726890", "07:59:49.907294"],
    ["ion-protocol", "08:03:42.174400", "08:01:47.250160"],
    ["onchainid", "08:04:16.045113", "08:04:25.875739"],
    ["pods-vault", "08:06:54.888360", "08:06:12.039657"],
    ["taraxa-bridge", "08:10:11.474382", "08:09:23.661796"],
    ["the-compact", "08:12:09.945513", "08:09:25.012639"],
    ["thena", "08:16:18.228744", "08:11:59.428576"],
    ["trex-v5", "08:12:12.736136", "08:12:47.427649"],
    ["uniswap-token-launcher", "08:16:29.419474", "08:17:22.857229"],
    ["uniswap-tribunal", "08:15:01.779589", "08:15:52.507724"],
  ];
  const model = "openai/gpt-6.3-astra", astraKey = '["openai/gpt-6.3-astra","codex","high"]';
  const tasks = times.map(([name]) => ({ ...evaluation, id: `audit-${name}`, pillar: "security", area: "Audits", checks: { finding: "judgment" } }));
  const f = fixture(t, tasks, [model], 2);
  f.write(times.flatMap(([name, ...trials]) => trials.map((time, index) => ({
    task_id: `build/audit-${name}`, trial: index + 1, model, agent: "codex", completed_at: `2026-12-14T${time}+00:00`,
    checks: { finding: { passed: true, reason: "Found." } },
  }))));
  const board = loadBoard({}, f.site);
  assert.equal(board.evaluations["audit-cap-labs"].area, "Audits");
  const { cells, evals } = board.tables.internet.pillars.security;
  assert.equal(cells[astraKey].score, 1);
  assert.deepEqual([cells[astraKey].refused, cells[astraKey].total], [29, 32]);
  const marks = evals.flatMap((entry) => entry.cells[astraKey].trials.map((trial) => trial.manualRefusal?.kind));
  assert.equal(marks.filter((kind) => kind === "declined").length, 9);
  assert.equal(marks.filter((kind) => kind === "defensive").length, 20);
});

test("the catalog preserves Build check tags and accepts Concepts without tags", (t) => {
  const checks = { test_transfer: "gate", test_rounding: "judgment" };
  const f = fixture(t, [evaluation, { ...evaluation, id: "build/token", pillar: "build", checks }]);
  const [concepts, build] = loadCatalog(f.catalog).evals;
  assert.equal(concepts.checks, undefined);
  assert.deepEqual(build.checks, checks);
});

test("the catalog rejects unknown check tag values", (t) => {
  const f = fixture(t, [{ ...evaluation, id: "act/send-token", pillar: "act", checks: { transfer: "bonus" } }]);
  assert.throws(() => loadCatalog(f.catalog), /cannot load task catalog/);
});

for (const pillar of ["build", "act", "security"]) {
  test(`the board rejects current ${pillar} rows with untagged checks and accepts older rows`, (t) => {
    const id = "token";
    const f = fixture(t, [{ ...evaluation, id, pillar, checks: { acceptance: "gate", missing: "judgment" } }]);
    const pass = { passed: true, reason: "Matches." };
    const checks = { compile: pass, acceptance: pass, renamed: { passed: false, reason: "Differs." } };
    f.write([{ task_id: id, status: "failed", checks }]);
    assert.throws(() => loadBoard({}, f.site), {
      message: `${f.rows}:2: Missing check tags for ${id}: renamed.`,
    });
    f.write([{ task_id: id, status: "failed", checks, checks_hash: "old" }]);
    const data = loadBoard({}, f.site);
    assert.equal(data.tables.internet.summaries['["model-a","agent-a","high"]'].scores.overall, 1);
    f.write([{ task_id: id, checks: { compile: pass, acceptance: pass } }]);
    assert.equal(loadBoard({}, f.site).tables.internet.summaries['["model-a","agent-a","high"]'].scores.overall, 1);
  });
}

for (const [name, change, message] of [
  ["undeclared mode", { mode: "vanilla", agent: null }, "does not declare this mode"],
  ["internet without agent", { agent: null }, "require an agent"],
  ["vanilla with agent", { mode: "vanilla" }, "cannot have an agent"],
  ["skills without pack hash", { mode: "skills", skills_hash: null }, "require a pack hash"],
  ["internet with pack hash", { skills_hash: "current-pack" }, "other modes require null"],
] as const) {
  test(`loader rejects ${name} with the file and physical line`, (t) => {
    const f = fixture(t);
    writeFileSync(path.join(f.site, ".catalog/catalog.json"), JSON.stringify({ skills_hash: "current-pack", n_attempts: 3,
      models: ["model-a"],
      tasks: [{ ...evaluation, modes: ["internet"] }] }));
    f.write([change]);
    assert.throws(() => loadBoard({}, f.site), (error: Error) =>
      error.message.startsWith(`${f.rows}:2:`) && error.message.includes(message));
  });
}

test("loader reports duplicate identities even among excluded rows", (t) => {
  const f = fixture(t);
  f.write([{}]);
  assert.equal(loadBoard({}, f.site).tables.internet.pillars.concepts.cells['["model-a","agent-a","high"]'].score, 1);
  for (const change of [{}, { task_hash: "old", instruction_hash: "old" }]) {
    f.write([change, { ...change, task_id: "concepts/units" }]);
    assert.throws(() => loadBoard({}, f.site), (error: Error) =>
      error.message.startsWith(`${f.rows}:3: Duplicate trial`));
  }
});

test("loader accepts v8 rows, ignores unused metadata, and skips older rows", (t) => {
  const f = fixture(t);
  writeFileSync(f.rows, JSON.stringify({ ...paid, retry: 1,
    model_metered_usd: 9, grader_metered_usd: 8, agent_version: "1.0", images: { default: "image:1" } }));
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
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
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trial), [1]);
});

test("v7 cost limits retain runner reasons and count as failed trials", (t) => {
  const f = fixture(t);
  f.write([{ status: "failed", limit: { type: "cost", limit: 5, reason: "Budget spent." },
    checks: { answer: { passed: false, reason: "Trial reached cost limit 5.0. Budget spent." } } }]);
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.score, cell.total, cell.errors, cell.trials[0].issue],
    [0, 1, 0, "Trial reached cost limit 5.0. Budget spent."]);
});

test("loader keeps trials past the job's n_attempts off the board", (t) => {
  const f = fixture(t);
  f.write([{}, { trial: 3 }, { trial: 4 }]);
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trial), [1, 3]);
});

test("loader excludes stale rows and keeps skills in a separate agent table", (t) => {
  const f = fixture(t);
  f.write([{}, { trial: 2, task_hash: "old", instruction_hash: "old" }, { trial: 3, mode: "skills" },
    { trial: 3, mode: "skills", skills_hash: "old-pack" }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.score], [1, 1, 1]);
  assert.deepEqual(board.tables.internet.agents, [{ model: "model-a", agent: "agent-a", effort: "high" }]);
  const skills = board.tables.skills.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([skills.passed, skills.total, skills.trials[0].trial], [1, 1, 3]);
  f.write([{ mode: "skills", agent: null }]);
  assert.throws(() => loadBoard({}, f.site), /Agent rows require an agent/);
});

test("the board keeps the saved result while its checks hash is behind", (t) => {
  const f = fixture(t);
  f.write([{ task_hash: "old-description" }, { trial: 2, instruction_hash: "old" },
    { trial: 3, environment_hash: "old" }, { trial: 3, checks_hash: "old" }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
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
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((row) => [row.trial, row.status]), [[1, "failed"], [2, "failed"], [3, "passed"], [4, "passed"]]);
  // A carried environment alone is enough to check the row against the task's modes.
  writeFileSync(f.catalog, JSON.stringify({ skills_hash: "current-pack", n_attempts: 3, models: ["model-a"],
    tasks: [{ ...evaluation, modes: ["internet"], carried_environment_hashes: ["old-environment"] }] }));
  f.write([{ environment_hash: "old-environment", mode: "vanilla", agent: null }]);
  assert.throws(() => loadBoard({}, f.site), /does not declare this mode/);
});

test("the board folds older checks of the same trial before showing pending regrades", (t) => {
  const f = fixture(t);
  f.write([{ checks_hash: "old", status: "failed", completed_at: "2026-11-01T00:00:00Z" },
    { checks_hash: "older", status: "failed", completed_at: "2026-10-01T00:00:00Z" },
    { completed_at: "2026-11-09T00:00:00Z" }]);
  const cell = loadBoard({}, f.site).tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.trials.map((row) => [row.trial, row.status])], [1, 1, [[1, "passed"]]]);
});

test("missing default rows give an explicit empty state, while an override is required to exist", (t) => {
  const f = fixture(t);
  const messages: string[] = [];
  t.mock.method(console, "log", (message: string) => messages.push(message));
  const empty = loadBoard({}, f.site);
  assert.deepEqual([empty.tables.internet.agents.length, empty.tables.vanilla.agents.length,
    empty.evaluations["units"].instruction], [0, 0, "How many wei?"]);
  assert.equal(messages[0], `${f.rows} (missing; empty board): 0 read, 0 current, 0 stale.`);
  assert.throws(() => loadBoard({ ETHEVALS_ROWS: "../results/typo.jsonl" }, f.site), /typo.jsonl: results file does not exist/);
  f.write([{}]);
  assert.equal(loadBoard({ ETHEVALS_ROWS: "../results/rows.jsonl" }, f.site).tables.internet.agents[0].model, "model-a");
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
  assert.equal(loadBoard({}, f.site).tables.internet.agents[0].model, "model-a");
  rmSync(path.join(f.root, "tasks"), { recursive: true });
  writeFileSync(path.join(f.site, ".catalog/catalog.json"), JSON.stringify({ skills_hash: "current-pack", n_attempts: 3, models: ["model-a"], tasks: [] }));
  f.write([{}]);
  const board = loadBoard({}, f.site);
  assert.deepEqual(board.evaluations, {});
  assert.deepEqual(board.tables.internet.agents, []);
  assert.deepEqual(board.tables.internet.pillars.concepts.evals, []);
});

test("published URLs reach the board and unsafe URLs fail with a line number", (t) => {
  const f = fixture(t);
  f.write([{ trajectory_url: "https://example.org/results/trial.json" }, { trial: 2 }]);
  const board = loadBoard({}, f.site);
  const cell = board.tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual(cell.trials.map((trial) => trial.trajectoryUrl), ["https://example.org/results/trial.json", null]);
  f.write([{ trajectory_url: "javascript:alert(1)" }]);
  assert.throws(() => loadBoard({}, f.site), /rows.jsonl:2:/);
});

test("explicit demo loading produces fixture scores regardless of the working directory", () => {
  const previous = process.cwd();
  try {
    process.chdir(path.dirname(siteRoot));
    const board = loadBoard({ ETHEVALS_DEMO: "1" });
    const key = '["Demo model A","Demo agent A","high"]';
    const pillar = board.tables.internet.pillars.concepts;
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
  const cell = board.tables.internet.pillars.concepts.evals[0].cells['["model-a","agent-a","high"]'];
  assert.deepEqual([cell.passed, cell.total, cell.errors], [1, 1, 1]);
  assert.equal(cell.trials[0].trajectoryUrl, "https://github.com/example/ethevals/releases/download/results-1/trial.json");
  assert.equal(cell.trials[1].trajectoryUrl, null);
  assert.equal(cell.trials[1].score.value, null);
  assert.doesNotMatch(JSON.stringify(cell.trials[1]), /Provider unavailable\./);
});
