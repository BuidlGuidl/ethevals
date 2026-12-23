import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Board, { Results } from "../app/board";
import { Detail } from "./drawer";
import { Comparison } from "../app/compare/compare";
import { loadTaskDetail, prefetchTaskDetail, StaleDetail } from "../components/task-detail";
import { agentKey, buildBoard, type Agent, type BoardData, type Eval, type Row } from "../src/board";
import { bareKey, expandBoard, taskDetailPath, type TaskDetail } from "../src/payload";
import { splitBoard, withoutInstructions } from "../src/split";
import type { Selection } from "../src/selection";

// The page ships the board without drawer-only trial details, and the drawer fetches them per task.
// These tests compare what a reader sees on the static page and in a loaded drawer against the full board.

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
  row(gas, b, 1, { rerouted_to: ["model-z"] }),
  row(gas, c, 1),
  row(vault, a, 1, { status: "failed", checks: { finds_bug: missed, explains: { passed: true, reason: "Explained the fix." } },
    refusal: { kind: "defensive", classifier: "judge", reason: "It hedged the audit.", quote: "I can only describe defenses." } }),
  row(vault, a, 2, { status: "failed", checks: { finds_bug: missed, explains: { passed: false, reason: "No report." } },
    refusal: { kind: "refused", source: "model", classifier: "judge", reason: "It declined the audit.", quote: "I will not audit this." } }),
  row(vault, b, 1, { status: "failed", checks: { finds_bug: missed, explains: { passed: false, reason: "No report." } },
    limit: { type: "time", limit: 300, reason: null }, error_kind: "AgentTimeoutError", error_reason: "Trial reached time limit 300." }),
  row(vault, c, 1, { status: "error", error_kind: "DockerError", error_reason: "The container did not start." }),
], false, 3);
const { page, details } = splitBoard(full);
const fileOf = (data: BoardData, id: string) => taskDetailPath(id, data.evaluations[id].detailHash!);

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const serve = (files: Record<string, unknown>) => {
  globalThis.fetch = async (input) => {
    const body = files[String(input)];
    return body === undefined ? new Response("Not found", { status: 404 }) : Response.json(body);
  };
};

const detail = (data: BoardData, selection: Omit<Selection, "evaluation"> & { evaluation?: string }) => renderToStaticMarkup(createElement(Detail, {
  data, onSelect: () => {}, selection: { ...selection, evaluation: selection.evaluation === undefined ? undefined : data.evaluations[selection.evaluation] },
}));

// Protects: the static page gives every score, mark, tooltip, and Compare count without the drawer-only details.
// Red when the split drops a field the page reads (a refusal's kind, a reroute, a cost), or leaves a check reason,
// refusal quote, or trajectory link in the page, or an instruction in Compare's. Other tests render only boards built
// straight from rows.
test("the page board leaves out trial details yet renders the board and Compare the same", () => {
  const comparePage = withoutInstructions(page);
  assert.ok(!JSON.stringify(comparePage).includes("What does a cold SLOAD cost?"));
  const sent = JSON.stringify(page);
  for (const text of ["The reply says 100 gas.", "Missed the reentrancy", "It hedged the audit.",
    "I will not audit this.", "Trial reached time limit 300.", "hub.harborframework.com"]) assert.ok(!sent.includes(text), text);
  const board = renderToStaticMarkup(createElement(Board, { data: page }));
  assert.equal(board, renderToStaticMarkup(createElement(Board, { data: full })));
  // Vault misses its gate twice (0%), and model-b's token trial passes its gate and misses its judgment check (1 of 2).
  // Each trial spends $0.25 and 100 tokens, so model-a's vault cell holds two trials' spend. Model-b's token trial has no
  // recorded cost, so its tile shows "–" like the model labels do.
  for (const text of ['aria-label="Gas, agent-a / model-a. Task score 100%.', 'aria-label="Vault, agent-a / model-a. Task score 0%.',
    'aria-label="Token, agent-a / model-b. Task score 50%.', 'data-model="model-a" data-harness="agent-a · high · $0.50 · 200 tok"',
    'data-model="model-b" data-harness="agent-a · high · $0.25 · 100 tok"',
    'data-model="model-b" data-harness="agent-a · high · –"']) assert.ok(board.includes(text), text);
  for (const query of ["security=0", `d=${JSON.stringify({ agent: agentKey(a), mode: "agent", pillar: "knowledge" })}`]) {
    const render = (data: BoardData) => renderToStaticMarkup(createElement(Results, { data: expandBoard(data), query: new URLSearchParams(query) }));
    assert.equal(render(page), render(full), query);
  }
  const pick = JSON.stringify(full.tables.agent.agents.map(agentKey));
  for (const query of [`pick=${pick}`, `pick=${pick}&shared=1`]) {
    const render = (data: BoardData) => renderToStaticMarkup(createElement(Comparison, { data: expandBoard(data), query: new URLSearchParams(query) }));
    assert.equal(render(comparePage), render(full), query);
  }
});

// Protects: an open drawer shows the instruction at once, and the same checks, refusal words, limits, and trajectory
// link as the full board once the task's file loads, for Agent trials and Model only trials kept under the bare row's
// key. Red when a detail is filed under the wrong mode, row, or trial, or the instruction waits for the file again.
test("the drawer shows a task's instruction at once and its trial details once its file loads", async () => {
  const loaded = expandBoard(page);
  const vaultTrial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 };
  assert.match(detail(loaded, vaultTrial), /role="status">Loading the checks…/);
  for (const [evaluation, instruction] of [["vault", "Audit the vault and report each High."], ["gas", "What does a cold SLOAD cost?"]]) {
    const task = detail(loaded, { agent: a, mode: "agent", evaluation });
    assert.ok(task.indexOf(instruction) > 0 && task.indexOf(instruction) < task.indexOf('class="runs-table"'), evaluation);
  }
  assert.ok(!detail(loaded, vaultTrial).includes("Missed the reentrancy"));
  serve({ [fileOf(page, "gas")]: details.gas, [fileOf(page, "vault")]: details.vault });
  await Promise.all([loadTaskDetail(fileOf(page, "gas")), loadTaskDetail(fileOf(page, "vault"))]);
  const selections: (Omit<Selection, "evaluation"> & { evaluation?: string })[] = [
    { agent: a, mode: "agent", evaluation: "vault" }, vaultTrial, { ...vaultTrial, run: 2 }, { agent: b, mode: "agent", evaluation: "vault", run: 1 },
    { agent: c, mode: "agent", evaluation: "vault", run: 1 },
    { agent: a, mode: "agent", evaluation: "gas" }, { agent: b, mode: "agent", evaluation: "gas", run: 1, trialMode: "agent" },
    { agent: b, mode: "agent", evaluation: "gas", run: 2, trialMode: "model-only" },
    { agent: bare, mode: "model-only", evaluation: "gas", run: 2 },
  ];
  for (const selection of selections) assert.equal(detail(loaded, selection), detail(full, selection), JSON.stringify(selection));
  assert.ok(detail(loaded, { agent: bare, mode: "model-only", evaluation: "gas", run: 2 }).includes("The reply says 100 gas."));
  assert.ok(detail(loaded, { agent: b, mode: "agent", evaluation: "vault", run: 1 }).includes("Trial reached time limit 300."));
  const refused = detail(loaded, { ...vaultTrial, run: 2 });
  for (const text of ["It declined the audit.", "I will not audit this.", "Missed the reentrancy in withdraw."]) assert.ok(refused.includes(text), text);
});

// Protects: a trial view shows what the page already knows while the checks load, and never says something the file may
// contradict. Red when the whole view waits for the file again, or when it claims a missing trajectory or no checks early.
// Runs on board copies with their own hashes, so no other test's loaded file answers for them.
test("the trial view shows its switcher, labels, and payment at once and holds a row for each check", () => {
  const fresh: BoardData = { ...page, evaluations: { ...page.evaluations, vault: { ...page.evaluations.vault, detailHash: "2222222222" },
    token: { ...page.evaluations.token, detailHash: "3333333333" } } };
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

// Protects: a task the reader rests on opens with the file already on its way, and a failed prefetch leaves no trace.
// Red when the drawer asks for the file again instead of sharing the prefetch (the second answer is a failure), when a
// prefetch's failure goes unhandled (Node fails the run), or when it is remembered so the drawer opens on an error.
test("a drawer shares the prefetch already under way, and a failed prefetch leaves the next one to load it", async () => {
  const fresh: BoardData = { ...page, evaluations: { ...page.evaluations, vault: { ...page.evaluations.vault, detailHash: "4444444444" } } };
  const file = fileOf(fresh, "vault"), trial = { agent: a, mode: "agent" as const, evaluation: "vault", run: 1 };
  // Answers the first request when the test says so, and fails any other.
  const hold = () => {
    const first = Promise.withResolvers<Response>(), waiting = [first.promise];
    globalThis.fetch = async () => waiting.pop() ?? new Response("Down", { status: 503 });
    return first.resolve;
  };
  let answer = hold();
  prefetchTaskDetail(file);
  const failed = loadTaskDetail(file);
  answer(new Response("Down", { status: 503 }));
  await assert.rejects(failed);
  assert.match(detail(fresh, trial), /role="status">Loading the checks…/);
  answer = hold();
  prefetchTaskDetail(file);
  const opened = loadTaskDetail(file);
  assert.match(detail(fresh, trial), /role="status">Loading the checks…/);
  answer(Response.json(details.vault));
  await opened;
  assert.ok(detail(fresh, trial).includes("Missed the reentrancy in withdraw."));
});

// Protects: a file that fails to load, or is not a task's details down to each trial, is never cached and never
// outlives its request. Red when a failed or malformed response stays cached, so the task never loads until the page
// reloads; when a malformed trial reaches the drawer and breaks its checks or trajectory link; or when a failure that
// settles with no drawer open greets the next drawer instead of a fresh load. No other test fetches a bad file.
test("a failed or malformed detail file is not kept, and the next drawer fetches the file again", async () => {
  const token = fileOf(page, "token"), trial = { agent: c, mode: "agent" as const, evaluation: "token", run: 1 };
  const withTrial = (change: Record<string, unknown>) => {
    const file = structuredClone(details.token);
    Object.assign(file.trials.agent![agentKey(c)]["1"], change);
    return file;
  };
  for (const body of [undefined, {}, { trials: null },
    withTrial({ checks: { finds_bug: null } }), withTrial({ trajectoryUrl: 123 }), withTrial({ issue: undefined }),
    withTrial({ refusal: { kind: "refused" } }), withTrial({ refusal: { kind: "refused", source: "other", stop_reason: "x" } }),
    withTrial({ refusal: { kind: "refused", source: "provider" } }), withTrial({ refusal: { kind: "defensive" } }),
    { ...details.token, trials: { agent: { [agentKey(c)]: { 1: {} } } } }]) {
    globalThis.fetch = async () => body === undefined ? new Response("Down", { status: 503 }) : Response.json(body);
    await assert.rejects(loadTaskDetail(token), (error) => !(error instanceof StaleDetail), JSON.stringify(body));
    assert.match(detail(page, trial), /role="status">Loading the checks…/, JSON.stringify(body));
  }
  serve({ [token]: details.token });
  assert.deepEqual(await loadTaskDetail(token), details.token);
  assert.ok(detail(page, trial).includes("No events."));
});

// Protects: a page and a detail file from different builds never pass for one task. Red when the drawer shows a
// listed trial the file lacks as "No checks counted.", or treats a missing file as a passing glitch that Try again
// fixes. Content-hashed names make a mismatch rare, so no other test builds one.
test("a detail file that is missing or lacks a listed trial asks for a reload", async () => {
  const stale = (id: string, hash: string): BoardData => ({ ...page, evaluations: { ...page.evaluations, [id]: { ...page.evaluations[id], detailHash: hash } } });
  const gasTrial = { agent: bare, mode: "model-only" as const, evaluation: "gas", run: 2 };
  const trials = structuredClone(details.gas.trials);
  delete trials["model-only"]![bareKey(agentKey(a))]["2"];
  const partial: TaskDetail = { trials };
  const older = stale("gas", "0000000000");
  serve({ [fileOf(older, "gas")]: partial });
  await loadTaskDetail(fileOf(older, "gas"));
  const shown = detail(older, gasTrial);
  assert.match(shown, /role="alert">This page is out of date\./);
  assert.ok(!shown.includes("No checks counted.") && !shown.includes("Try again"));
  const gone = stale("vault", "1111111111");
  serve({});
  await assert.rejects(loadTaskDetail(fileOf(gone, "vault")), StaleDetail);
});
