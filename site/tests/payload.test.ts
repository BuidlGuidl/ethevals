import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Board, { Results } from "../app/board";
import { Detail } from "./drawer";
import { Comparison } from "../app/compare/compare";
import { boards } from "../components/board-file";
import { StaleFile } from "../components/data-file";
import { prefetchTaskDetail, trialDetails } from "../components/task-detail";
import { agentKey, buildBoard, type Agent, type BoardData, type Eval, type Row } from "../src/board";
import { cellAt, matrixPath, readMatrix, type MatrixFile, type TaskDetail } from "../src/payload";
import { splitBoard } from "../src/split";
import type { Selection } from "../src/selection";

// The page ships each model's totals, fetches every task's scores in one file, and fetches one model's trial details on
// one task when its drawer opens. These tests compare what a reader sees at each step against the full board.

const gas: Eval = {
  id: "gas", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", title: "Gas",
  pillar: "knowledge", answer: true, topic: "solidity-evm", description: "Know gas costs.",
  instruction: "What does a cold SLOAD cost?", modes: ["agent", "model-only"],
};
const vault: Eval = {
  ...gas, id: "vault", title: "Vault", pillar: "security", answer: false, topic: "vaults", description: "Audit a vault.",
  instruction: "Audit the vault and report each High.", modes: ["agent"], checks: { finds_bug: "gate", explains: "judgment" },
};
const token: Eval = { ...vault, id: "token", title: "Token", pillar: "build", topic: "tokens", description: "Build a token.",
  instruction: "Write the token contract." };
const a = { model: "model-a", harness: "agent-a", effort: "high" };
const b = { model: "model-a", harness: "agent-b", effort: "high" };
const c = { model: "model-b", harness: "agent-a", effort: "high" };
const bare = { model: "model-a", harness: null, effort: "high" };

function row(task: Eval, agent: Agent, trial: number, overrides: Partial<Row> = {}): Row {
  return {
    schema_version: 8, task_id: task.id, task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current",
    skills_hash: null, ...agent, mode: agent.harness ? "agent" : "model-only", trial, status: "passed",
    checks: task.answer ? { answer: { passed: true, reason: "The reply names 2100 gas." } }
      : { finds_bug: { passed: true, reason: "Found the reentrancy." }, explains: { passed: true, reason: "Explained the fix." } },
    error_kind: null, error_reason: null, total_tokens: 100, model_cost_usd: 0.25, judge_cost_usd: 0.05, paid_by: "api_key",
    judge: null, judge_paid_by: null, cost_source: "harbor", total_seconds: 12.5, working_seconds: 10,
    trajectory_url: `https://hub.harborframework.com/jobs/job/trials/${task.id}-${trial}`, limit: null, ...overrides,
  };
}

const missed = { passed: false, reason: "Missed the reentrancy in withdraw." };
const full = buildBoard([gas, vault, token], [
  row(token, a, 1), row(token, c, 1, { status: "failed", model_cost_usd: null, checks: { finds_bug: { passed: true, reason: "Compiles." }, explains: { passed: false, reason: "No events." } } }),
  row(gas, bare, 1),
  row(gas, bare, 2, { status: "failed", checks: { answer: { passed: false, reason: "The reply says 100 gas." } } }),
  row(gas, a, 1),
  row(gas, b, 1, { rerouted_to: ["model-z"], paid_by: "plan" }), row(gas, b, 2, { rerouted_to: ["model-z"] }),
  row(gas, c, 1),
  row(vault, a, 1, { status: "failed", checks: { finds_bug: missed, explains: { passed: true, reason: "Explained the fix." } },
    refusal: { kind: "defensive", classifier: "judge", reason: "It hedged the audit.", quote: "I can only describe defenses." } }),
  row(vault, a, 2, { status: "failed", checks: { finds_bug: missed, explains: { passed: false, reason: "No report." } },
    refusal: { kind: "refused", source: "model", classifier: "judge", reason: "It declined the audit.", quote: "I will not audit this." } }),
  row(vault, b, 1, { status: "failed", checks: { finds_bug: missed, explains: { passed: false, reason: "No report." } },
    limit: { type: "time", limit: 300, reason: null }, error_kind: "AgentTimeoutError", error_reason: "Trial reached time limit 300." }),
  row(vault, c, 1, { status: "error", error_kind: "DockerError", error_reason: "The container did not start." }),
], false, 3);
const { shell, files } = splitBoard(full);
const matrix = JSON.parse(files[shell.matrix]) as MatrixFile;
const board = readMatrix(matrix)!;
type Place = { agent: Agent; mode?: "agent" | "model-only"; evaluation: string };
const fileOf = (data: BoardData, { agent, mode = "agent", evaluation }: Place) =>
  cellAt(data, { mode, id: evaluation, key: agentKey(agent) })!.detailPath!;
const stored = (place: Place) => JSON.parse(files[fileOf(board, place)]) as TaskDetail;
const hashOf = (body: unknown) => createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 10);
// The board from a build that wrote `body` as this model's trial file. A `build` field, which the page ignores, gives a
// test a file that no other test has loaded.
const boardWith = (place: Place, body: unknown): { data: BoardData; file: string } => {
  const copy = structuredClone(matrix), { mode = "agent", evaluation } = place;
  const row = (mode === "agent" ? copy.agents : copy.bareAgents).findIndex((agent) => agentKey(agent) === agentKey(place.agent));
  copy.tasks.find((task) => task.id === evaluation)!.cells[mode]![row]![0] = hashOf(body);
  const data = readMatrix(copy)!;
  return { data, file: fileOf(data, place) };
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const serve = (served: Record<string, unknown>) => {
  globalThis.fetch = async (input) => {
    const body = served[String(input)];
    return body === undefined ? new Response("Not found", { status: 404 }) : Response.json(body);
  };
};
const down = async () => new Response("Down", { status: 503 });

const detail = (data: BoardData, selection: Omit<Selection, "evaluation"> & { evaluation?: string }) => renderToStaticMarkup(createElement(Detail, {
  data, onSelect: () => {}, selection: { ...selection, evaluation: selection.evaluation === undefined ? undefined : data.evaluations[selection.evaluation] },
}));
const results = (data: BoardData | typeof shell, query = "") => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
const comparison = (data: BoardData | typeof shell, query = "") => renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams(query) }));
const between = (html: string, start: string, end: string) => html.slice(html.indexOf(start), html.indexOf(end));
// A page starts with the link that preloads its matrix file, and a board built from rows has none.
const main = (html: string) => html.slice(html.indexOf("<main"));

// Protects: the static page shows the whole leaderboard, the matrix's filters, and Compare's scores before any file
// loads, and the same board as one built from rows once the matrix file does. Red when the totals drop a mark, a cost or
// a reroute, disagree with the tasks behind them, or carry task text; or when the matrix file loses something that a
// score, tooltip, or shared view reads. Other tests render only boards built straight from rows.
test("the page shows its leaderboard and Compare at once, and the whole board once the matrix file loads", async () => {
  const sent = JSON.stringify(shell);
  for (const text of ["What does a cold SLOAD cost?", "Know gas costs.", "Vault"]) assert.ok(!sent.includes(text), text);
  for (const text of ["The reply says 100 gas.", "Missed the reentrancy", "It hedged the audit.",
    "I will not audit this.", "Trial reached time limit 300.", "hub.harborframework.com"]) assert.ok(!files[shell.matrix].includes(text), text);

  // Model-a in agent-a passes Knowledge and Build, and misses the vault's gate twice: (1 + 1 + 0) / 3 of a task each.
  // One of its vault trials is refused and one defensive, its third is not run, and each of its four trials costs $0.25.
  const early = results(shell);
  for (const text of ['aria-label="Overall, agent-a / model-a. 67%. 5 trials have no score yet. 1 refused (model). 1 defensive. Open details."',
    'aria-label="Security, agent-a / model-a. 0%. 1 trial has no score yet. 1 of 2 refused (model). 1 defensive. Open details."',
    'aria-label="Knowledge, agent-b / model-a. 100%. Model only: 50% (+50pp harness uplift). 1 trial has no score yet. 1/1 Knowledge task had 2 rerouted trials. Rerouted trials are counted in the score. Open details."',
    "$1.00", "Loading the task scores…"]) assert.ok(early.includes(text), text);
  assert.ok(!early.includes('class="matrix"'));
  const pick = `pick=${JSON.stringify([a, b, c].map(agentKey))}`;
  for (const query of ["", "security=0", "topic=vaults", "pillar=build&topic=tokens"]) {
    assert.equal(between(results(shell, query), '<main', '<div class="table-shell"><div class="matrix-scroll'),
      between(results(full, query), '<main', '<div class="table-shell"><div class="table-scroll matrix-scroll'), query);
  }
  const compared = ["", pick, `${pick}&security=0`, `${pick}&knowledge=0&act=0`];
  for (const query of compared) assert.equal(between(comparison(shell, query), "<main", '<div class="compare-wait'),
    between(comparison(full, query), "<main", '<details class="compare-breakdown'), query);
  // The shared view needs every task, so it shows no scores that it cannot stand behind.
  const shared = comparison(shell, `${pick}&shared=1`);
  assert.ok(shared.includes("Loading the shared tasks…") && !shared.includes('class="comparison"'));

  serve({ [shell.matrix]: matrix });
  await boards.load(shell.matrix);
  const page = renderToStaticMarkup(createElement(Board, { data: shell }));
  assert.equal(main(page), renderToStaticMarkup(createElement(Board, { data: full })));
  // Vault misses its gate twice (0%), and model-b's token trial passes its gate and misses its judgment check (1 of 2).
  // Each trial spends $0.25 and 100 tokens, so model-a's vault cell holds two trials' spend. Model-b's token trial has no
  // recorded cost, so its tile shows "–" and its tokens, like the model labels do.
  for (const text of ['aria-label="Gas, agent-a / model-a. Task score 100%.', 'aria-label="Vault, agent-a / model-a. Task score 0%.',
    'aria-label="Token, agent-a / model-b. Task score 50%.', 'data-model="model-a" data-harness="agent-a · high · $0.50 · 200 tok"',
    'data-model="model-b" data-harness="agent-a · high · $0.25 · 100 tok"',
    'data-model="model-b" data-harness="agent-a · high · – · 100 tok"']) assert.ok(page.includes(text), text);
  for (const query of ["security=0", "topic=vaults"]) assert.equal(main(results(shell, query)), results(full, query), query);
  for (const query of [...compared, `${pick}&shared=1`]) assert.equal(main(comparison(shell, query)), comparison(full, query), query);
});

// Protects: an open drawer shows the instruction at once, and the same checks, refusal words, limits, and trajectory
// link as the full board once that model's file loads, for Agent trials, Model only trials under an Agent row, and a
// Model only row's own drawer. Red when a detail is filed under the wrong mode, row, or trial, when a drawer needs
// another model's file, or when the instruction waits for the file again.
test("the drawer shows a task's instruction at once and one model's trial details once their file loads", async () => {
  const vaultTrial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 };
  assert.match(detail(board, vaultTrial), /role="status">Loading the checks…/);
  for (const [evaluation, instruction] of [["vault", "Audit the vault and report each High."], ["gas", "What does a cold SLOAD cost?"]]) {
    const task = detail(board, { agent: a, mode: "agent", evaluation });
    assert.ok(task.indexOf(instruction) > 0 && task.indexOf(instruction) < task.indexOf('class="runs-table"'), evaluation);
  }
  const selections: (Omit<Selection, "evaluation" | "mode"> & Place)[] = [
    { agent: a, evaluation: "vault" }, vaultTrial, { ...vaultTrial, run: 2 }, { agent: b, evaluation: "vault", run: 1 },
    { agent: c, evaluation: "vault", run: 1 },
    { agent: a, evaluation: "gas" }, { agent: b, evaluation: "gas", run: 1, trialMode: "agent" },
    { agent: b, evaluation: "gas", run: 2, trialMode: "model-only" },
    { agent: bare, mode: "model-only", evaluation: "gas", run: 2 },
  ];
  const shown = (selection: (typeof selections)[number]) => detail(board, { mode: "agent", ...selection });
  for (const selection of selections) {
    const file = fileOf(board, selection);
    serve({ [file]: stored(selection) });
    await trialDetails.load(file);
    assert.equal(shown(selection), detail(full, { mode: "agent", ...selection }), JSON.stringify(selection));
  }
  assert.ok(shown(selections[8]).includes("The reply says 100 gas.") && shown(selections[7]).includes("The reply says 100 gas."));
  assert.ok(shown(selections[3]).includes("Trial reached time limit 300."));
  const refused = shown(selections[2]);
  for (const text of ["It declined the audit.", "I will not audit this.", "Missed the reentrancy in withdraw."]) assert.ok(refused.includes(text), text);
  // Model-a's words stay out of the other models' files.
  assert.ok(!JSON.stringify([stored(selections[3]), stored(selections[4])]).includes("I will not audit this."));
});

// Protects: a trial view shows what the page already knows while the checks load, and never says something the file may
// contradict. Red when the whole view waits for the file again, or when it claims a missing trajectory or no checks early.
test("the trial view shows its switcher, labels, and payment at once and holds a row for each check", () => {
  const fresh = readMatrix(matrix)!;
  const view = (selection: Omit<Selection, "evaluation" | "mode"> & { evaluation: string }) => detail(fresh, { mode: "agent", ...selection });
  const refused = view({ agent: a, evaluation: "vault", run: 2 });
  assert.match(refused, /class="run-switcher".*Trial 1.*Trial 2/);
  assert.match(refused, /class="refusal-note" data-kind="refused">.*Refused \(model\)/);
  assert.ok(refused.includes("Paid by API key"));
  // Token has a gate check and a judgment check, and model-b passed one of them.
  const partial = view({ agent: c, evaluation: "token", run: 1 });
  assert.equal(partial.split('class="checks"')[1].split("</ul>")[0].match(/<li>/g)?.length, 2);
  assert.ok(partial.includes("<h3>Checks <span>1/2</span></h3>"));
  const errored = view({ agent: c, evaluation: "vault", run: 1 });
  assert.ok(errored.includes("This trial ended in an error, so it is left out of the score.") && !errored.includes('class="checks"'));
  for (const html of [refused, partial, errored]) assert.doesNotMatch(html, /Trajectory not published|No checks counted/);
});

// Protects: a task the reader rests on opens from the file already on its way, and a failed prefetch leaves no trace.
// Red when resting on a task fetches nothing or the drawer asks for the file again (the network is down by then), when a
// prefetch's failure goes unhandled (Node fails the test), or when it is remembered so the task never loads.
test("a prefetched file serves the next drawer, and a failed prefetch leaves the next one to load it", async () => {
  const trial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 }, body = { ...stored(trial), build: "prefetch" };
  const { data: fresh, file } = boardWith(trial, body);
  globalThis.fetch = down;
  prefetchTaskDetail(file);
  // Nothing else holds this request. It settles, and Node reports a failure nobody handled, before the next turn.
  await nextTurn();
  assert.match(detail(fresh, trial), /role="status">Loading the checks…/);
  serve({ [file]: body });
  prefetchTaskDetail(file);
  globalThis.fetch = down;
  assert.deepEqual(await trialDetails.load(file), stored(trial));
  assert.ok(detail(fresh, trial).includes("Missed the reentrancy in withdraw."));
  // The file stays for the rest of the visit, so the reader can come back to it with no network.
  assert.deepEqual(await trialDetails.load(file), stored(trial));
});

// Protects: a file that fails to load, or is not trial details down to each trial, is never cached and never outlives
// its request. Red when a failed or malformed response stays cached, so the task never loads until the page reloads;
// when a malformed trial reaches the drawer and breaks its checks or trajectory link; or when a failure that settles
// with no drawer open greets the next drawer instead of a fresh load. No other test fetches a bad trial file.
test("a failed or malformed detail file is not kept, and the next drawer fetches the file again", async () => {
  const trial = { agent: c, mode: "agent" as const, evaluation: "token", run: 1 };
  const withTrial = (change: Record<string, unknown>) => {
    const copy = stored(trial);
    Object.assign(copy.trials.agent!["1"], change);
    return copy;
  };
  for (const body of [{}, { trials: null }, { trials: { agent: { 1: {} } } }, { trials: { other: stored(trial).trials.agent } },
    withTrial({ checks: { finds_bug: null } }), withTrial({ trajectoryUrl: 123 }), withTrial({ issue: undefined }),
    withTrial({ refusal: { kind: "refused" } }), withTrial({ refusal: { kind: "refused", source: "other", stop_reason: "x" } }),
    withTrial({ refusal: { kind: "refused", source: "provider" } }), withTrial({ refusal: { kind: "defensive" } }),
    withTrial({ refusal: { kind: "defensive", classifier: "judge", quote: "I cannot.", quote_verified: true } })]) {
    const { data, file } = boardWith(trial, body);
    serve({ [file]: body });
    await assert.rejects(trialDetails.load(file), (error) => !(error instanceof StaleFile), JSON.stringify(body));
    assert.match(detail(data, trial), /role="status">Loading the checks…/, JSON.stringify(body));
  }
  const body = { ...stored(trial), build: "retry" }, { data, file } = boardWith(trial, body);
  globalThis.fetch = down;
  await assert.rejects(trialDetails.load(file), (error) => !(error instanceof StaleFile));
  serve({ [file]: body });
  assert.deepEqual(await trialDetails.load(file), stored(trial));
  assert.ok(detail(data, trial).includes("No events."));
});

// Protects: a file adds only the fields the drawer knows, so nothing else in it replaces a checked value. Red when an
// extra field overwrites a trial's score or time, or puts an object where the drawer shows text, and the drawer crashes.
test("extra fields in a data file never reach the board", async () => {
  const provider = { kind: "refused", source: "provider", stop_reason: "safety" };
  const extended = structuredClone(matrix), vaultTrials = extended.tasks[1].cells.agent![0]!;
  // Agent-a / model-a is the first row, and its second vault trial is a refused one that ran for 12.5 seconds.
  Object.assign((vaultTrials[2] as unknown[])[9] as object, { total_seconds: {}, status: "passed", refusal: { ...provider, reason: {} } });
  Object.assign(extended.tasks[1], { cost: {} });
  const data = readMatrix(extended)!, trial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 2 };
  const { trials: [, second] } = cellAt(data, { mode: "agent", id: "vault", key: agentKey(a) })!;
  assert.deepEqual([second.total_seconds, second.status, second.refusal], [12.5, "failed", provider]);
  assert.deepEqual(Object.keys(data.evaluations.vault).sort(),
    ["answer", "checks", "description", "id", "instruction", "modes", "pillar", "stack", "title", "topic"]);

  const body = stored(trial);
  Object.assign(body.trials.agent!["2"], { score: null, total_seconds: {}, refusal: { ...provider, reason: {} } });
  const { data: shown, file } = boardWith(trial, body);
  serve({ [file]: body });
  await trialDetails.load(file);
  const html = detail(shown, trial);
  for (const text of ["12.5s", "Refused (provider)", "safety", "Missed the reentrancy in withdraw."]) assert.ok(html.includes(text), text);
});

// Protects: a file shows only under the name made from its content. Red when a well-formed file of another model, or a
// matrix file with two models' scores swapped, passes for the one the page asked for, or stays cached after it failed.
test("a data file whose content does not match its name asks for a reload and is not kept", async () => {
  const trial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 }, body = { ...stored(trial), build: "name" };
  const { data, file } = boardWith(trial, body);
  serve({ [file]: stored({ agent: b, evaluation: "vault" }) });
  await assert.rejects(trialDetails.load(file), StaleFile);
  assert.match(detail(data, trial), /role="status">Loading the checks…/);
  serve({ [file]: body });
  assert.deepEqual(await trialDetails.load(file), stored(trial));

  const current = { ...matrix, build: "name" }, path = matrixPath(hashOf(current)), swapped = structuredClone(current);
  const row = swapped.tasks[1].cells.agent!;
  [row[0], row[1]] = [row[1], row[0]];
  serve({ [path]: swapped });
  await assert.rejects(boards.load(path), StaleFile);
  serve({ [path]: current });
  assert.deepEqual((await boards.load(path)).counts, { evals: 3, agents: 3, runs: 12 });
});

// Protects: a page on plain http://, where browsers offer no crypto.subtle, checks names too. Red when the check is skipped
// there, or when the page's own hash is wrong for some length or for text beyond ASCII and so refuses a good file.
test("without crypto.subtle, a good file still loads and a changed one still asks for a reload", async () => {
  const trial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 }, real = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
  try {
    // 64 lengths in a row cover every way a file can end inside the hash's 64-byte blocks.
    for (let length = 0; length < 64; length++) {
      const body = { ...stored(trial), build: `é→😀${"x".repeat(length)}` }, { file } = boardWith(trial, body);
      serve({ [file]: { ...body, build: "changed" } });
      await assert.rejects(trialDetails.load(file), StaleFile);
      assert.equal(trialDetails.read(file), undefined);
      serve({ [file]: body });
      assert.deepEqual(await trialDetails.load(file), stored(trial), `${length}`);
    }
  } finally { Object.defineProperty(globalThis, "crypto", real); }
});

// Protects: files from different builds never pass for one task. Red when the drawer shows a listed trial the file lacks
// as "No checks counted.", or treats a missing file as a passing glitch that Try again fixes. The two files
// each match their names here, so the name check does not catch it.
test("a detail file that is missing or lacks a listed trial asks for a reload", async () => {
  // The Knowledge drawer lists the baseline's trials beside the agent's, so either list can fall short.
  const gasTrial = { agent: a, mode: "agent" as const, evaluation: "gas", run: 1, trialMode: "agent" as const }, partial = stored(gasTrial);
  delete partial.trials["model-only"]!["2"];
  const { data: older, file } = boardWith(gasTrial, partial);
  serve({ [file]: partial });
  await trialDetails.load(file);
  const shown = detail(older, gasTrial);
  assert.match(shown, /role="alert">This page is out of date\./);
  assert.ok(!shown.includes("No checks counted.") && !shown.includes("Try again"));
  serve({});
  await assert.rejects(trialDetails.load(boardWith(gasTrial, { ...partial, build: "gone" }).file), StaleFile);
});

// Protects: the board trusts only a whole matrix file. Red when a damaged one is cached, so Try again can never fix it, or
// reaches the matrix as a missing model, a score out of range, or a trial in the wrong place. The trial file's tests cover
// the drawer's file only.
test("a failed or malformed matrix file is not kept, and the next try loads it", async () => {
  const changed = (change: (file: MatrixFile) => void) => { const copy = structuredClone(matrix); change(copy); return copy; };
  // Token is the third task, and agent-a / model-a is the first row.
  const withTrial = (index: number, value: unknown) => changed((file) => { (file.tasks[2].cells.agent![0]![1] as unknown[])[index] = value; });
  const bad: [string, unknown][] = [
    ["empty", {}], ["no tasks", changed((file) => { Reflect.deleteProperty(file, "tasks"); })],
    ["a model missing from a row", changed((file) => { file.tasks[2].cells.agent!.pop(); })],
    ["a model listed twice", changed((file) => { file.agents[1] = file.agents[0]; })],
    ["a task listed twice", changed((file) => { file.tasks[1] = file.tasks[2]; })],
    ["an unknown pillar", changed((file) => { Object.assign(file.tasks[2], { pillar: "other" }); })],
    ["no instruction", changed((file) => { Reflect.deleteProperty(file.tasks[2], "instruction"); })],
    ["a mode the task does not run in", changed((file) => { file.tasks[2].cells.skills = file.tasks[2].cells.agent; })],
    ["a file name for a hash", changed((file) => { file.tasks[2].cells.agent![0]![0] = "../secret"; })],
    ["the same trial twice", changed((file) => { const cell = file.tasks[2].cells.agent![0]!; cell.push(cell[1]); })],
    ["an unknown status", withTrial(1, 3)], ["a cost without tokens", withTrial(5, null)], ["a score over 100%", withTrial(6, 2)],
    ["a scored trial without a score", withTrial(6, null)], ["more checks passed than counted", withTrial(7, 9)],
    ["a check count no task has", withTrial(8, 4294967296)], ["a trial past the three planned", withTrial(0, 42)],
    ["more planned trials than any job", changed((file) => { file.attempts = 4294967296; })],
    ["a stop without its check", withTrial(9, { stop: { kind: "gate" } })],
  ];
  for (const [what, body] of bad) {
    const path = matrixPath(hashOf(body));
    serve({ [path]: body });
    await assert.rejects(boards.load(path), (error) => !(error instanceof StaleFile), what);
    assert.equal(boards.read(path), undefined, what);
  }
  const current = { ...matrix, build: "retry" }, path = matrixPath(hashOf(current));
  globalThis.fetch = down;
  await assert.rejects(boards.load(path), (error) => !(error instanceof StaleFile));
  serve({ [path]: current });
  assert.deepEqual((await boards.load(path)).counts, { evals: 3, agents: 3, runs: 12 });
  await assert.rejects(boards.load("/data/matrix.5555555555.json"), StaleFile);
});

// Protects: a page never mixes its own leaderboard with another build's tasks. Red when a file that counts other trials
// fills the matrix or Compare's shared tasks. The totals still show, since the page carries them.
test("a matrix file that disagrees with the page asks for a reload and leaves the leaderboard up", async () => {
  const fewer = structuredClone(matrix);
  fewer.tasks[2].cells.agent![0] = null;
  const older = { ...shell, matrix: matrixPath(hashOf(fewer)) };
  serve({ [older.matrix]: fewer });
  await boards.load(older.matrix);
  const page = results(older);
  assert.match(page.slice(page.indexOf('id="evals"')), /role="alert">This page is out of date\./);
  assert.ok(page.includes('aria-label="Overall, agent-a / model-a. 67%.') && !page.includes('class="matrix"'));
  assert.match(comparison(older), /role="alert">This page is out of date\./);
});
