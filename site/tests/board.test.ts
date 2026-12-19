import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Board, { Detail, Results } from "../app/board";
import Compare from "../app/compare/compare";
import { buildBoard, agentKey, type Eval, type Row, type Agent } from "../src/board";
import { currentRows, loadBoard, parseRows } from "../src/load";
import { decodeSelection, encodeSelection, type Selection } from "../src/selection";
import { Configuration } from "../components/configuration";
import { money, peers } from "../components/scores";
import { taskHint } from "../components/trial-display";

const evaluation: Eval = {
  id: "units", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", title: "Units", pillar: "act", answer: true, topic: "solidity-evm",
  description: "Check units.", instruction: "How many wei equal one ether?", modes: ["agent", "model-only"],
};
const agent = { model: "model-a", agent: "agent-a", effort: "high" };
function row(overrides: Partial<Row> = {}): Row {
  return {
    schema_version: 8, task_id: "units", task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", skills_hash: null,
    ...agent, mode: "agent", trial: 1, status: "passed",
    checks: { answer: { passed: true, reason: "The answer matches." } }, error_kind: null, error_reason: null,
    total_tokens: 100, model_cost_usd: 0.2, judge_cost_usd: 0.05,
    paid_by: "api_key", judge: null, judge_paid_by: null, cost_source: "harbor", total_seconds: 8, working_seconds: 7,
    trajectory_url: null, limit: null, ...overrides,
  };
}

// The text a reader sees on the first label's cost and token line, and on each drawer task list row.
const strip = (html: string) => html.replace(/<[^>]*>/g, "");
const spend = (html: string) => {
  // Stop at the next label, so a label without its line can't borrow the next one's.
  const label = html.match(/class="configuration">(?:(?!class="configuration")[\s\S])*/)?.[0];
  const line = label?.match(/<\/small><small>([\s\S]*?)<\/small>/)?.[1];
  return line === undefined ? undefined : strip(line);
};
const taskSpends = (html: string) => [...html.matchAll(/class="task-cost">((?:<span[^>]*>[^<]*<\/span>|[^<])*)<\/span>/g)].map((match) => strip(match[1]));

function getCell(evaluation: Eval, agent: Agent, mode: "agent" | "model-only", rows: Row[]) {
  return buildBoard([evaluation], rows).tables[mode].pillars[evaluation.pillar].evals[0].cells[agentKey(agent)];
}

test("the drawer labels the full Harbor Hub trial and the release fallback", () => {
  for (const [url, label] of [
    ["https://hub.harborframework.com/jobs/job-id/trials/trial-id", "Open full trial on Harbor Hub ↗"],
    ["https://github.com/owner/repo/releases/download/results-1/trajectory.json", "Open trajectory ↗"],
  ]) {
    const data = buildBoard([evaluation], [row({ trajectory_url: url })]);
    const panel = renderToStaticMarkup(createElement(Detail, {
      data, selection: { evaluation, pillar: "act", agent, mode: "agent", run: 1 },
      onSelect: () => {},
    }));
    assert.ok(panel.includes(`href="${url}" target="_blank" rel="noreferrer">${label}</a>`));
  }
});

const failure = { status: "failed", checks: { answer: { passed: false, reason: "The answer differs." } } } as const;

const emptyTwice: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } },
  no_answer: [{ kind: "empty", stop_reason: "stop" }, { kind: "empty", stop_reason: "stop" }] };
// A row refused twice before ADR 0048 keeps its failed no_answer check after the backfill moves the refusal.
const providerRefused: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } },
  no_answer: [], refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } };

test("the drawer tells a provider refusal from an empty reply", () => {
  for (const [rows, label] of [[providerRefused, /class="refusal-note" data-kind="refused">.*Refused \(provider\)<\/span>.*<code>AgentSafetyRefusalError<\/code>/],
    [emptyTwice, /<p class="negative">Empty reply<\/p>/]] as const) {
    const data = buildBoard([evaluation], [row(rows)]);
    const panel = renderToStaticMarkup(createElement(Detail, {
      data, selection: { evaluation, pillar: "act", agent, mode: "agent", run: 1 }, onSelect: () => {},
    }));
    assert.match(panel, label);
    assert.equal(data.tables.agent.summaries[agentKey(agent)].total, 1);
  }
});

test("refused trials get their own label and dot", () => {
  const rows = [row(providerRefused), row({ trial: 2 })];
  const task = (data: ReturnType<typeof buildBoard>) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation, agent, mode: "agent" }, onSelect: () => {} }));
  const counted = task(buildBoard([evaluation], rows));
  assert.match(counted, /data-state="refused"[^>]*><svg[^>]*lucide-shield-ban[^>]*>.*?<\/svg><\/span>0%<\/span><\/td><td class="refusal-text">Refused \(provider\)<\/td>/);
  assert.doesNotMatch(task(buildBoard([evaluation], [row({ trial: 2 })])), /refusal|data-state="refused"/);
});

test("only the Overall and pillar drawers carry the refusal status item; the task drawer's rows say it", () => {
  const rows = [row(providerRefused), row({ trial: 2 })];
  const drawer = (data: ReturnType<typeof buildBoard>, selection: Selection) =>
    renderToStaticMarkup(createElement(Detail, { data, selection, onSelect: () => {} }));
  const data = buildBoard([evaluation], rows);
  for (const selection of [{ agent, mode: "agent" }, { agent, mode: "agent", pillar: "act" }] as Selection[]) {
    assert.match(drawer(data, selection), /data-kind="refusal"[^>]*>.*?1 refused<\/button>/);
  }
  const task = drawer(data, { evaluation, agent, mode: "agent" });
  assert.doesNotMatch(task, /drawer-status-bar/);
  assert.match(task, /class="refusal-text">Refused \(provider\)<\/td>/);
});

test("a refused trial view gives the refusal note without repeating it as a no-answer check", () => {
  const view = (data: ReturnType<typeof buildBoard>) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation, agent, mode: "agent", run: 1 }, onSelect: () => {} }));
  const html = view(buildBoard([evaluation], [row(providerRefused)]));
  assert.match(html, /class="refusal-note" data-kind="refused">/);
  assert.doesNotMatch(html, /class="entry-check"|No answer twice\.|No checks counted|Empty reply/);
  // An empty reply is not a refusal, so its no-answer check stays listed.
  assert.match(view(buildBoard([evaluation], [row(emptyTwice)])), /class="entry-check">.*<b>No answer<\/b><small>No answer twice\.<\/small>/);
});

test("a passed trial with a refusal record keeps its score and shows no refusal", () => {
  const data = buildBoard([evaluation], [row({ refusal: { kind: "refused", source: "model", quote: "I won't.", classifier: "c" } })]);
  const view = renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation, agent, mode: "agent", run: 1 }, onSelect: () => {} }));
  assert.equal(data.tables.agent.summaries[agentKey(agent)].scores.overall, 1);
  assert.doesNotMatch(view, /refusal|Refused/);
});

test("row parsing keeps the models a trial was rerouted to, and the board drops them from errors", () => {
  const parsed = parseRows([row({ rerouted_to: ["claude-opus-4-8"] }), row({ trial: 2 })].map((entry) => JSON.stringify(entry)).join("\n"), "results.jsonl", [evaluation]);
  assert.deepEqual(parsed.map((entry) => entry.rerouted_to), [["claude-opus-4-8"], undefined]);
  assert.throws(() => parseRows(JSON.stringify(row({ rerouted_to: [""] })), "results.jsonl", [evaluation]), /results.jsonl:1:.*[\s\S]*rerouted_to/);
  const trials = getCell(evaluation, agent, "agent", [
    row({ rerouted_to: ["claude-opus-4-8"] }), row({ trial: 2, rerouted_to: [] }), row({ trial: 3, ...error, rerouted_to: ["claude-opus-4-8"] }),
  ]).trials;
  assert.deepEqual(trials.map((trial) => trial.rerouted_to), [["claude-opus-4-8"], undefined, undefined]);
});

test("rerouted trials are flagged on every score they count in, down to the trial", () => {
  const data = buildBoard([evaluation], [row({ ...failure, rerouted_to: ["claude-opus-4-8"] }), row({ trial: 2 })]);
  const html = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() }));
  const top = html.slice(html.indexOf('id="leaderboard"'), html.indexOf('id="evals"'));
  const marks = (section: string) => [...section.matchAll(/class="reroute-info" role="img" aria-label="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(marks(top), [
    "1/1 task had a rerouted trial. Rerouted trials are counted in the score.",
    "1/1 Act task had a rerouted trial. Rerouted trials are counted in the score.",
  ]);
  assert.match(top, /aria-label="Overall, agent-a \/ model-a\. 50%\. 1\/1 task had a rerouted trial\. Rerouted trials are counted in the score\. Open details\."/);
  assert.deepEqual(marks(html.slice(html.indexOf('id="evals"'))),
    ["1/2 trials rerouted to another model. Rerouted trials are counted in the score."]);
  const other = { ...agent, model: "model-b" };
  const compared = buildBoard([evaluation], [row({ ...failure, rerouted_to: ["claude-opus-4-8"] }), row({ trial: 2 }), row({ ...other })]);
  assert.match(renderToStaticMarkup(createElement(Compare, { data: compared })),
    /class="reroute-info" role="img" aria-label="1\/1 task had a rerouted trial\. Rerouted trials are counted in the score\."/);

  const drawer = (selection: Selection) => renderToStaticMarkup(createElement(Detail, { data, selection, onSelect: () => {} }));
  for (const selection of [{ agent, mode: "agent" }, { agent, mode: "agent", pillar: "act" }] as Selection[]) {
    const rolled = drawer(selection);
    assert.match(rolled, /class="drawer-status-bar"[^>]*>(?:(?!<\/div>).)*data-kind="reroute"[^>]*>.*?1 rerouted<\/button>/);
    assert.match(rolled, /class="heat-chip"[^>]*title="1\/2 trials rerouted to another model\."><span class="heat-chip-mark" role="img" aria-label="1\/2 trials rerouted to another model\.">/);
  }
  const task = drawer({ evaluation, agent, mode: "agent" });
  assert.doesNotMatch(task, /drawer-status-bar/);
  assert.deepEqual([...task.matchAll(/Trial (\d)<\/button>(<span class="trial-reroute-icon[^"]*" role="img" aria-label="([^"]+)")?/g)].map((match) => [match[1], match[3]]),
    [["1", "Rerouted to Opus 4.8."], ["2", undefined]]);

  const first = drawer({ evaluation, agent, mode: "agent", run: 1 });
  assert.match(first, /class="reroute-note">.*Rerouted mid-trial to Opus 4\.8\.<\/p>/);
  assert.match(first, /aria-label="Trial 1 · 0% · 0\/1 passed · Rerouted to Opus 4\.8"[^>]*>Trial 1<span class="trial-reroute-icon" title="Rerouted to Opus 4\.8\."/);
  assert.doesNotMatch(first, /Model breakdown|<table/);
  assert.doesNotMatch(drawer({ evaluation, agent, mode: "agent", run: 2 }), /reroute-note/);
});

test("a board without rerouted trials shows no reroute marks", () => {
  const data = buildBoard([evaluation], [row(), row({ trial: 2 })]);
  const compared = buildBoard([evaluation], [row(), row({ trial: 2 }), row({ ...agent, model: "model-b" })]);
  const compareHtml = renderToStaticMarkup(createElement(Compare, { data: compared }));
  assert.match(compareHtml, /class="comparison"/);
  for (const html of [
    renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() })),
    compareHtml,
    renderToStaticMarkup(createElement(Detail, { data, selection: { agent, mode: "agent" }, onSelect: () => {} })),
    renderToStaticMarkup(createElement(Detail, { data, selection: { evaluation, agent, mode: "agent" }, onSelect: () => {} })),
    renderToStaticMarkup(createElement(Detail, { data, selection: { evaluation, agent, mode: "agent", run: 1 }, onSelect: () => {} })),
  ]) assert.doesNotMatch(html, /reroute|Rerouted|drawer-status-bar/);
});

const error = { status: "error", checks: {}, error_kind: "execution", error_reason: "Sandbox stopped." } as const;

test("an Act task score averages its trial scores and excludes errors", () => {
  const cell = getCell(evaluation, agent, "agent", [row(), row({ trial: 2 }), row({ trial: 3, ...failure }), row({ trial: 4, ...error })]);
  assert.deepEqual({ state: cell.state, score: cell.score, passed: cell.passed, total: cell.total, errors: cell.errors },
    { state: "score", score: 2 / 3, passed: 2, total: 3, errors: 1 });
  assert.equal(cell.trials[3].score.value, null);
  assert.equal(cell.trials[3].issue, "");
});

test("planned trials without a score are counted and marked on the board", () => {
  const tasks: Eval[] = [evaluation, { ...evaluation, id: "token", title: "Token", pillar: "build", answer: false },
    { ...evaluation, id: "page", title: "Page", pillar: "build", answer: false }, { ...evaluation, id: "swap", title: "Swap", pillar: "act", answer: false, modes: ["model-only"] }];
  const data = buildBoard(tasks, [row(), row({ trial: 2, ...failure }),
    row({ task_id: "token" }), row({ task_id: "token", trial: 2, ...error })], false, 2);
  const table = data.tables.agent, key = agentKey(agent);
  const cells = (pillar: "act" | "build") => table.pillars[pillar].evals.map((entry) => entry.cells[key].missing);
  // An error and a trial that never ran both count. A mode the task does not declare plans nothing.
  assert.deepEqual([cells("act"), cells("build")], [[0, 0], [1, 2]]);
  assert.deepEqual([table.pillars.act.cells[key].missing, table.pillars.build.cells[key].missing, table.summaries[key].missing], [0, 3, 3]);
  assert.equal(buildBoard(tasks, [row()]).tables.agent.summaries[key].missing, 0);
  const page = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() }));
  // Overall, Build, and the one scored Build task carry the icon. The unrun task keeps its dash.
  assert.deepEqual([...page.matchAll(/class="unscored-info" role="img" aria-label="([^"]+)"/g)].map((match) => match[1]),
    ["3 trials have no score yet.", "3 trials have no score yet.", "1 trial has no score yet."]);
  assert.ok(page.includes('title="No trials yet">–</span>'));
  // The Overall and pillar drawers collect unscored counts in the unified status bar. Task and trial views list each trial instead.
  const drawer = (selection: Parameters<typeof Detail>[0]["selection"]) => renderToStaticMarkup(createElement(Detail, { data, selection, onSelect: () => {} }));
  const token = tasks[1];
  // Overall counts one Act task at 50% and two Build tasks at 100%; the Swap task is Model only.
  assert.match(drawer({ agent, mode: "agent" }), /<p>83% · 3 scored trials<\/p><div class="drawer-status-bar".*data-kind="unscored"[^>]*>.*?3 unscored<\/button>/);
  assert.ok(!drawer({ agent, mode: "agent", pillar: "act" }).includes("drawer-status-bar"));
  assert.match(drawer({ agent, mode: "agent", pillar: "build" }), /class="drawer-status-bar".*data-kind="unscored"[^>]*>.*?3 unscored<\/button>/);
  const task = drawer({ agent, mode: "agent", evaluation: token });
  assert.ok(!task.includes("drawer-status-bar"));
  assert.match(task, /Trial 2<\/button><\/td><td><span class="trial-score">.*?<\/span>Not scored<\/span>/);
  assert.ok(!drawer({ agent, mode: "agent", evaluation: token, run: 1 }).includes("drawer-status-bar"));
  // The Page task never ran: both planned trials get a row that cannot be opened.
  const page2 = drawer({ agent, mode: "agent", evaluation: tasks[2] });
  assert.deepEqual([...page2.matchAll(/<tr class="not-run"><td>Trial (\d)<\/td><td>Not run yet<\/td>/g)].map((match) => match[1]), ["1", "2"]);
  assert.ok(!page2.includes('class="run-open"'));
});

test("the task drawer lists a Not run yet row for each planned trial number without a saved trial", () => {
  const data = buildBoard([evaluation], [row({ trial: 2 }), row({ trial: 4, ...error })], false, 5);
  const html = renderToStaticMarkup(createElement(Detail, { data, selection: { evaluation, agent, mode: "agent" }, onSelect: () => {} }));
  const order = [...html.matchAll(/<tr( class="not-run")?><td>(?:<button[^>]*>)?Trial (\d)/g)].map((match) => `${match[2]}${match[1] ? " not run" : ""}`);
  assert.deepEqual(order, ["1 not run", "2", "3 not run", "4", "5 not run"]);
  assert.equal((html.match(/class="run-open"/g) ?? []).length, 2);
  // Without planned attempts nothing is listed as not run.
  const unplanned = renderToStaticMarkup(createElement(Detail, { data: buildBoard([evaluation], [row({ trial: 2 })]),
    selection: { evaluation, agent, mode: "agent" }, onSelect: () => {} }));
  assert.doesNotMatch(unplanned, /Not run yet/);
});

test("unsupported, unrun, and failed cells have distinct states", () => {
  const naBoard = buildBoard([{ ...evaluation, modes: ["model-only"] }, { ...evaluation, id: "b" }], [row({ task_id: "b" })]);
  const na = naBoard.tables.agent.pillars.act.evals[0].cells[agentKey(agent)];
  const pendingBoard = buildBoard([evaluation, { ...evaluation, id: "b" }], [row({ task_id: "b" })]);
  const pending = pendingBoard.tables.agent.pillars.act.evals[0].cells[agentKey(agent)];
  const failed = getCell(evaluation, agent, "agent", [row(failure)]);
  assert.deepEqual([na, pending, failed].map(({ state, score, passed, total }) => ({ state, score, passed, total })), [
    { state: "na", score: null, passed: 0, total: 0 },
    { state: "pending", score: null, passed: 0, total: 0 },
    { state: "score", score: 0, passed: 0, total: 1 },
  ]);
});

test("an error-only cell has no score, and a time limit counts as a failure", () => {
  const pending = getCell(evaluation, agent, "agent", [row(error)]);
  const limited = getCell(evaluation, agent, "agent", [row({ ...failure,
    limit: { type: "time", limit: 300, reason: null }, checks: {
      answer: { passed: false, reason: "Trial reached time limit 300." },
      second: { passed: false, reason: "Trial reached time limit 300." },
    } })]);
  assert.deepEqual([pending.state, pending.score, pending.errors], ["pending", null, 1]);
  assert.deepEqual([limited.state, limited.score, limited.total], ["score", 0, 1]);
  assert.equal(limited.trials[0].issue, "Trial reached time limit 300.");
  assert.equal(limited.trials[0].checks.answer.reason, "Trial reached time limit 300.");
});

test("pillar means give tasks equal weight and skip tasks without scored trials", () => {
  const board = buildBoard([evaluation, { ...evaluation, id: "b" }, { ...evaluation, id: "c" },
    { ...evaluation, id: "d", modes: ["model-only"] }], [
    row(), row({ task_id: "b" }), row({ task_id: "b", trial: 2, ...failure }),
    row({ task_id: "b", trial: 3, ...failure }), row({ task_id: "c", ...error }),
  ]);
  const cell = board.tables.agent.pillars.act.cells[agentKey(agent)];
  assert.deepEqual({ score: cell.score, passed: cell.passed, total: cell.total, scoredEvals: cell.scoredEvals, errors: cell.errors },
    { score: 2 / 3, passed: 2, total: 4, scoredEvals: 2, errors: 1 });
});

test("mode, agent, model, and effort keep different agents apart", () => {
  const rows = [row(), row({ model: "model-b", ...failure }), row({ agent: "agent-b", ...failure }),
    row({ effort: "low", ...failure }), row({ mode: "model-only", agent: null, ...failure })];
  const cell = getCell(evaluation, agent, "agent", rows);
  const bare = getCell(evaluation, { ...agent, agent: null }, "model-only", rows);
  assert.deepEqual([cell.passed, cell.total, bare.passed, bare.total], [1, 1, 0, 1]);
  assert.deepEqual(buildBoard([evaluation], rows).tables["model-only"].agents, [{ model: "model-a", agent: null, effort: "high" }]);
});

test("the Model only table and its panel data include only declared Model only tasks", () => {
  const board = buildBoard([{ ...evaluation, pillar: "knowledge" }, { ...evaluation, id: "token", pillar: "build", answer: false, modes: ["agent"] }],
    [row({ mode: "model-only", agent: null })]);
  assert.deepEqual(board.tables["model-only"].visible, ["knowledge"]);
  assert.deepEqual(board.tables["model-only"].pillars.knowledge.evals.map((entry) => entry.id), ["units"]);
  assert.deepEqual(board.tables["model-only"].pillars.build.cells['["model-a",null,"high"]'],
    { state: "empty", score: null, refused: 0, defensive: 0, passed: 0, total: 0, errors: 0, missing: 0, cost: null, tokens: null, scoredEvals: 0 });
  assert.equal(board.tables.agent.pillars.build.evals[0].id, "token");
});

test("a pillar with no declared tasks for a mode differs from an unsupported task", () => {
  const board = buildBoard([evaluation, { ...evaluation, id: "check", pillar: "build", answer: false, modes: ["model-only"] }], [row()]);
  assert.deepEqual(board.tables.agent.pillars.security.cells[agentKey(agent)],
    { state: "empty", score: null, refused: 0, defensive: 0, passed: 0, total: 0, errors: 0, missing: 0, cost: null, tokens: null, scoredEvals: 0 });
  assert.equal(board.tables.agent.pillars.build.cells[agentKey(agent)].state, "empty");
  assert.equal(board.tables.agent.pillars.build.evals[0].cells[agentKey(agent)].state, "na");
  assert.equal(board.tables.agent.pillars.act.cells[agentKey(agent)].score, 1);
});

test("the table and panel both label an empty pillar as No tasks yet", () => {
  const data = buildBoard([evaluation], [row()]);
  const table = renderToStaticMarkup(createElement(Board, { data }));
  const panel = renderToStaticMarkup(createElement(Detail, {
    data, selection: { pillar: "security", agent, mode: "agent" },
    onSelect: () => {},
  }));
  assert.ok(table.includes('aria-label="Security, agent-a / model-a. No tasks yet. Open details."'));
  assert.ok(panel.includes('<p class="muted">No tasks yet</p>'));
  assert.ok(panel.includes("No tasks yet for this mode."));
});

test("the board labels null effort as the provider default", () => {
  const data = buildBoard([evaluation], [row({ effort: null }), row({ effort: "medium" })]);
  const html = renderToStaticMarkup(createElement(Board, { data }));
  assert.ok(html.includes("agent-a · effort provider default</small>"));
  assert.ok(html.includes("agent-a · effort medium</small>"));
});

test("each label shows what the agents spent on the trials under it, errors and refusals included, judges left out", () => {
  const build: Eval = { ...evaluation, id: "mint", title: "Mint", pillar: "build", answer: false, topic: "tokens", modes: ["agent"] };
  // Agent costs and tokens only. Units: 0.25 + a refused trial 0.5 = 0.75, 100 + 200 tokens.
  // Mint: an error 1 + 2 = 3, 1,000 + 2,000 tokens. Row: 3.75 and 3,300 tokens.
  const rows = [row({ model_cost_usd: 0.25, judge_cost_usd: 0.5, total_tokens: 100 }),
    row({ trial: 2, model_cost_usd: 0.5, judge_cost_usd: null, total_tokens: 200, ...providerRefused }),
    row({ task_id: "mint", status: "error", model_cost_usd: 1, judge_cost_usd: null, total_tokens: 1000 }),
    row({ task_id: "mint", trial: 2, status: "failed", model_cost_usd: 2, judge_cost_usd: 0.25, total_tokens: 2000 })];
  const data = buildBoard([evaluation, build], rows);
  const board = (query: string) => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
  const drawer = (selection: Omit<Selection, "agent" | "mode">) => spend(renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent, mode: "agent", ...selection }, onSelect: () => {} })));
  for (const query of ["", "pillar=act", "topic=tokens"]) {
    const html = board(query);
    assert.equal(spend(html), "$3.75 · 3.3K tok", query);
    assert.equal(spend(html.slice(html.indexOf('id="evals"'))), "$3.75 · 3.3K tok", query);
  }
  assert.equal(drawer({}), "$3.75 · 3.3K tok");
  assert.equal(drawer({ pillar: "build" }), "$3.00 · 3K tok");
  assert.equal(drawer({ pillar: "act" }), "$0.75 · 300 tok");
  assert.equal(drawer({ evaluation: data.evaluations["units"] }), "$0.75 · 300 tok");
  assert.equal(drawer({ evaluation: data.evaluations["mint"], run: 2 }), "$2.00 · 2K tok · 8.0s");
  assert.deepEqual(taskSpends(renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent, mode: "agent", pillar: "build" }, onSelect: () => {} }))), ["$3.00 · 3K tok"]);
});

test("unknown usage reads as one dash on the label, the drawer task list and the trials table, and a real zero stays", () => {
  // Units' only trial has no recorded cost, and the runner saved its missing token count as 0.
  // Mint's trial really cost $0 and used no tokens. Swap has no trials yet.
  const mint: Eval = { ...evaluation, id: "mint", title: "Mint" };
  const swap: Eval = { ...evaluation, id: "swap", title: "Swap" };
  const data = buildBoard([evaluation, mint, swap], [row({ model_cost_usd: null, total_tokens: 0, ...providerRefused }),
    row({ task_id: "mint", status: "error", model_cost_usd: 0, total_tokens: 0 })], false, 1);
  const detail = (selection: Omit<Selection, "agent" | "mode">) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent, mode: "agent", ...selection }, onSelect: () => {} }));
  const units = detail({ evaluation: data.evaluations["units"] });
  assert.equal(spend(units), "–");
  assert.equal(spend(detail({ evaluation: data.evaluations["units"], run: 1 })), "– · 8.0s");
  assert.equal(spend(detail({ evaluation: data.evaluations["swap"] })), "–");
  assert.equal(spend(detail({ pillar: "security" })), "–");
  // Trials table: time, tokens, cost.
  assert.match(units, /<td>8\.0s<\/td><td>–<\/td><td>–<\/td>/);
  const zero = detail({ evaluation: data.evaluations["mint"] });
  assert.equal(spend(zero), "$0 · 0 tok");
  assert.match(zero, /<td>8\.0s<\/td><td>0<\/td><td>\$0<\/td>/);
  const list = detail({ pillar: "act" });
  assert.deepEqual(taskSpends(list), ["–", "$0 · 0 tok", "–"]);
  assert.equal(spend(list), "$0 · 0 tok");
  for (const html of [units, detail({ evaluation: data.evaluations["swap"] })]) assert.ok(!html.includes("0 tok"));
});

test("only the trial view's label adds the trial's time, in the trials table's format, and leaves an unknown time off", () => {
  const data = buildBoard([evaluation], [row({ model_cost_usd: 0.44, total_tokens: 1_600_000, total_seconds: 369.6 }),
    row({ trial: 2, model_cost_usd: null, total_seconds: 86.5 }), row({ trial: 3, total_seconds: null })]);
  const detail = (run?: number) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation, agent, mode: "agent", run }, onSelect: () => {} }));
  assert.equal(spend(detail(1)), "$0.44 · 1.6M tok · 369.6s");
  assert.equal(spend(detail(2)), "– · 86.5s");
  assert.equal(spend(detail(3)), "$0.20 · 100 tok");
  const task = detail();
  assert.equal(spend(task), "$0.64 · 1.6M tok");
  assert.match(task, /<td>369\.6s<\/td>.*<td>86\.5s<\/td>.*<td>–<\/td><td>100<\/td>/s);
});

test("costs show whole dollars from $10, cents from $1, and two significant digits below", () => {
  assert.deepEqual([164.23, 10, 9.99, 2.934, 1, 0.3, 0.046, 0.023, 0.003, 0].map(money),
    ["$164", "$10", "$9.99", "$2.93", "$1.00", "$0.30", "$0.046", "$0.023", "$0.003", "$0"]);
  assert.equal(money(null), "–");
});

test("the board has no mode switch, and the skills table keeps its trial details", () => {
  const data = buildBoard([{ ...evaluation, modes: ["model-only", "agent", "skills"] }],
    [row(), row({ mode: "skills", ...failure })]);
  const html = renderToStaticMarkup(createElement(Board, { data }));
  assert.doesNotMatch(html, /aria-label="Which (task )?results"|Agent \+ Skills|Measures how coding agents/);
  const panel = renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation, pillar: "act", agent, mode: "skills", run: 1 },
    onSelect: () => {},
  }));
  assert.ok(panel.includes('class="trial-heading-score">0%</span>'));
  assert.ok(panel.includes("The answer differs."));
  assert.deepEqual([data.tables.agent.pillars.act.cells[agentKey(agent)].score,
    data.tables.skills.pillars.act.cells[agentKey(agent)].score], [1, 0]);
});

test("selection decoding accepts known ids and closes unknown or prototype-named ids", () => {
  const data = buildBoard([evaluation], [row()]);
  const input = { agent: agentKey(agent), mode: "agent", eval: evaluation.id, pillar: "act", list: true };
  const decode = (value: unknown) => decodeSelection(new URLSearchParams({ d: JSON.stringify(value) }), data);
  assert.deepEqual(decode(input), { agent, mode: "agent", evaluation: data.evaluations["units"], pillar: "act", fromList: true, run: undefined });
  for (const id of ["missing", "constructor", "toString", "__proto__"]) assert.equal(decode({ ...input, eval: id }), null);
  for (const value of [null, [], { ...input, agent: "missing" }, { ...input, mode: "missing" }, { ...input, pillar: "constructor" }]) assert.equal(decode(value), null);
  assert.equal(decodeSelection(new URLSearchParams({ d: "{" }), data), null);
  assert.equal(decodeSelection(new URLSearchParams({ eval: "constructor" }), data), null);
});

test("list rows have one task button and Overall groups them under pillar headings", () => {
  const data = buildBoard([evaluation, { ...evaluation, id: "token", pillar: "build", answer: false }], [row()]);
  const panel = renderToStaticMarkup(createElement(Detail, { data, selection: { agent, mode: "agent" }, onSelect: () => {} }));
  assert.equal((panel.match(/class="eval-list-row"/g) ?? []).length, 2);
  assert.ok(panel.includes('<h3>Act</h3>') && panel.includes('<h3>Build</h3>'));
  assert.ok(panel.includes('class="run-dot" data-state="full"') && panel.includes('class="heat-chip"'));
  const board = renderToStaticMarkup(createElement(Board, { data }));
  assert.ok(board.includes('id="eval-units"') && board.includes('<span class="eval-title">Units</span>'));
  assert.ok(board.includes('<span class="matrix-cell" data-empty="true" title="No trials yet">–</span>'));
  assert.ok(!board.includes("$ / pass"));
  // Overall plus the four pillars.
  assert.deepEqual([...board.matchAll(/class="sort-button">([A-Za-z]+)/g)].map((match) => match[1]),
    ["Overall", "Build", "Act", "Security", "Knowledge"]);
});

test("the matrix shows all four pillars, filters by pillar and topic, and ignores older mode links", () => {
  const data = buildBoard([{ ...evaluation, pillar: "knowledge" },
    { ...evaluation, id: "reentrancy", title: "Reentrancy", topic: "lending", modes: ["agent"] },
    { ...evaluation, id: "review", title: "Review", pillar: "security", answer: false, topic: "lending", modes: ["agent"] },
    { ...evaluation, id: "liquidation", title: "Liquidation", pillar: "knowledge", topic: "lending" },
  ], [row({ task_id: "reentrancy" })]);
  const all = ["Reentrancy", "Review", "Units", "Liquidation"];
  for (const [query, titles, counts] of [
    ["", all, "Build 0|Act 1|Security 1|Knowledge 2"],
    ["topic=lending", ["Reentrancy", "Review", "Liquidation"], "Build 0|Act 1|Security 1|Knowledge 1"],
    ["pillar=act&topic=lending", ["Reentrancy"], "Build 0|Act 1|Security 1|Knowledge 1"],
    ["pillar=security", ["Review"], "Build 0|Act 1|Security 1|Knowledge 2"],
    // Without Security the pillar link falls back to every task left.
    ["pillar=security&security=0", ["Reentrancy", "Units", "Liquidation"], "Build 0|Act 1|Knowledge 2"],
    ["pillar=knowledge", ["Units", "Liquidation"], "Build 0|Act 1|Security 1|Knowledge 2"],
    ["pillar=concepts&topic=lending", ["Liquidation"], "Build 0|Act 1|Security 1|Knowledge 1"],
    ["evals=model-only", all, "Build 0|Act 1|Security 1|Knowledge 2"],
    ["topic=unknown", all, "Build 0|Act 1|Security 1|Knowledge 2"],
    ["pillar=build&topic=lending", [], "Build 0|Act 1|Security 1|Knowledge 1"],
  ] as const) {
    const html = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
    const matrix = html.slice(html.indexOf('id="evals"'));
    assert.deepEqual([...matrix.matchAll(/class="eval-title">([^<]+)/g)].map((match) => match[1]), titles);
    const pillars = matrix.split('aria-label="Filter by pillar">')[1].split("</div>")[0];
    assert.equal([...pillars.matchAll(/>([A-Za-z]+) <span>(\d+)<\/span>/g)].map((match) => `${match[1]} ${match[2]}`).join("|"), counts);
    assert.match(matrix, /aria-label="Filter by pillar".*aria-label="Filter by topic"/s);
    if (!titles.length) assert.match(matrix, /No tasks match these filters\..*Clear filters/s);
    assert.ok(html.includes("agent-a / model-a. 100%. Open details."));
    assert.doesNotMatch(html, /Filter by domain|aria-label="Which task results"/);
  }
  const html = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() }));
  assert.deepEqual([...html.matchAll(/class="band-label">([A-Za-z]+)/g)].map((match) => match[1]), ["Act", "Security", "Knowledge"]);
});

test("a legacy Build drawer link follows a moved Security trial", () => {
  const audit: Eval = { ...evaluation, id: "audit-cap-labs", pillar: "security", answer: false };
  const data = buildBoard([audit], [row({ task_id: "audit-cap-labs" })]);
  const legacy = { agent: agentKey(agent), mode: "agent", pillar: "build", eval: "build/audit-cap-labs", list: true, run: 1 };
  const d = JSON.stringify(legacy);
  assert.deepEqual(decodeSelection(new URLSearchParams({ d }), data), {
    agent, mode: "agent", evaluation: data.evaluations["audit-cap-labs"], pillar: "security", fromList: true, run: 1,
  });
  assert.equal(decodeSelection(new URLSearchParams({ d: JSON.stringify({ ...legacy, pillar: "act" }) }), data), null);
});

test("older drawer links with internet, vanilla, and concepts open the same views", () => {
  const question: Eval = { ...evaluation, pillar: "knowledge" };
  const token: Eval = { ...evaluation, id: "token", title: "Token", pillar: "build", answer: false, modes: ["agent"] };
  const bare = { ...agent, agent: null };
  // Opposite outcomes and distinct trajectories in the two modes ensure a legacy Internet trial link opens the Agent trial.
  const data = buildBoard([question, token], [
    row({ mode: "model-only", agent: null, ...failure, trajectory_url: "https://example.com/bare-1.json" }),
    row({ mode: "agent", status: "passed", trajectory_url: "https://example.com/agent-1.json" }),
    row({ task_id: "token" }),
  ]);
  const decode = (value: object) => decodeSelection(new URLSearchParams({ d: JSON.stringify(value) }), data);
  assert.deepEqual(decode({ agent: agentKey(bare), mode: "vanilla", pillar: "concepts", eval: "concepts/units", list: true, run: 1 }),
    { agent: bare, mode: "model-only", pillar: "knowledge", evaluation: data.evaluations.units, fromList: true, run: 1 });
  assert.deepEqual(decode({ agent: agentKey(bare), mode: "model-only", pillar: "questions", eval: "units" }),
    { agent: bare, mode: "model-only", pillar: "knowledge", evaluation: data.evaluations.units, fromList: undefined, run: undefined });
  assert.deepEqual(decode({ agent: agentKey(agent), mode: "internet", pillar: "build", eval: "build/token" }),
    { agent, mode: "agent", pillar: "build", evaluation: data.evaluations.token, fromList: undefined, run: undefined });
  // The Agent table shows Knowledge too, so Agent links to a question open its comparison drawer.
  for (const mode of ["agent", "internet"]) assert.deepEqual(decode({ agent: agentKey(agent), mode, eval: "units" }),
    { agent, mode: "agent", pillar: undefined, evaluation: data.evaluations.units, fromList: undefined, run: undefined });
  const legacyRun = decode({ agent: agentKey(agent), mode: "internet", pillar: "concepts", eval: "concepts/units", run: 1 });
  assert.deepEqual(legacyRun,
    { agent, mode: "agent", pillar: "knowledge", evaluation: data.evaluations.units, fromList: undefined, run: 1, trialMode: "agent" });
  const rendered = renderToStaticMarkup(createElement(Detail, { data, selection: legacyRun!, onSelect: () => {} }));
  assert.ok(rendered.includes('href="https://example.com/agent-1.json"'));
  assert.ok(!rendered.includes("bare-1.json"));
  assert.match(rendered, /Trial 1\/1 <span class="trial-heading-score">100%<\/span>[\s\S]*?<p class="muted">Agent<\/p>/);
});

test("the Agent matrix orders configuration columns by Agent Overall score when Skills has no rows", () => {
  const token: Eval = { ...evaluation, id: "token", title: "Token", pillar: "build", answer: false, modes: ["agent"] };
  const data = buildBoard([token], [
    row({ task_id: "token", model: "alpha-model", status: "failed", checks: { ok: { passed: false, reason: "Failed." } } }),
    row({ task_id: "token", model: "zeta-model", status: "passed", checks: { ok: { passed: true, reason: "Passed." } } }),
  ]);
  const html = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() }));
  const matrix = html.slice(html.indexOf('id="evals"'));
  assert.ok(matrix.indexOf("zeta-model") < matrix.indexOf("alpha-model"));
});

test("unrun task rows show No trials yet and a dash, including errors without scored trials", () => {
  const data = buildBoard([evaluation,
    { ...evaluation, id: "reentrancy", title: "Reentrancy", topic: "lending" },
    { ...evaluation, id: "overflow", title: "Overflow", topic: "lending" },
  ], [row(), row({ task_id: "overflow", ...error })]);
  const panel = renderToStaticMarkup(createElement(Detail, { data, selection: { agent, mode: "agent" }, onSelect: () => {} }));
  assert.ok(panel.includes('<span class="heat-chip" data-empty="true" title="No trials yet"><span>–</span></span>'));
  assert.ok(panel.includes('<span class="heat-chip" data-empty="true" title="1 error. No scored trials."><span>–</span></span>'));
  assert.ok(!panel.includes("0/0"));
  const matrix = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams("topic=lending") }));
  assert.ok(matrix.includes('title="No trials yet">–</span>'));
  assert.ok(matrix.includes('title="1 error. No scored trials.\nTrial 1 · Error">–</span>'));
});

test("task details open the instruction and list one button per trial with compact counts", () => {
  const quiz = evaluation;
  const data = buildBoard([quiz], [row(), row({ trial: 2, ...failure, total_tokens: 7000, checks: {
    good: { passed: true, reason: "The units match." }, bad: { passed: false, reason: "The answer differs." },
  } }), row({ trial: 3, ...error })]);
  const selection = { evaluation: quiz, agent, mode: "agent" as const, pillar: "act" as const };
  const panel = renderToStaticMarkup(createElement(Detail, { data, selection, onSelect: () => {} }));
  assert.ok(panel.includes('<details class="prompt-disclosure" open=""><summary>Instruction</summary>'));
  assert.ok(panel.includes('<pre>How many wei equal one ether?</pre>'));
  assert.ok(panel.includes('<table class="runs-table">'));
  for (const label of ["Trial", "Trial score", "Checks", "Time", "Tokens", "Cost"]) assert.ok(panel.includes(`<th scope="col">${label}</th>`));
  assert.equal((panel.match(/class="run-open"/g) ?? []).length, 3);
  assert.ok(panel.includes('aria-label="Trial 2 · 0% · 1/2 passed. Open trial."'));
  assert.match(panel, /data-state="full"[^>]*><\/span>100%.*data-state="zero"[^>]*><\/span>0%.*data-state="error"[^>]*><svg[^>]*lucide-triangle-alert[^>]*>.*?<\/svg><\/span>Not scored/s);
  assert.ok(panel.includes('<td>1/2 passed</td>') && panel.includes('<td>7K</td>') && panel.includes('aria-hidden="true">›</td>'));
  assert.equal((panel.match(/open=""/g) ?? []).length, 1);
  assert.ok(!panel.includes('<ul class="checks">') && !panel.includes('class="run-row"'));
  assert.equal((panel.match(/class="back-button"/g) ?? []).length, 0);
  const fromList = renderToStaticMarkup(createElement(Detail, { data, selection: { ...selection, fromList: true }, onSelect: () => {} }));
  assert.match(fromList, /class="back-button"[\s\S]*?<\/svg>Act/);
});

test("trial details show the selected trial, failed reasons first, and a switcher back to all trials", () => {
  const data = buildBoard([evaluation], [row(), row({ trial: 2, ...failure, total_tokens: 7000, trajectory_url: "https://example.com/run.json", checks: {
    good: { passed: true, reason: "Test passed." }, bad: { passed: false, reason: "The answer differs." },
  } }), row({ trial: 3, ...error })]);
  const selection = { evaluation, agent, mode: "agent" as const, fromList: true as const, run: 2 };
  const panel = renderToStaticMarkup(createElement(Detail, { data, selection, onSelect: () => {} }));
  assert.match(panel, /<h1[^>]*>Trial 2\/3 <span class="trial-heading-score">0%<\/span><\/h1>/);
  assert.ok(panel.includes('<p>Units</p>') && panel.includes("agent-a · effort high</small>"));
  assert.ok(panel.includes('aria-label="Trials"') && panel.includes('aria-pressed="true" aria-label="Trial 2 · 0% · 1/2 passed"'));
  assert.match(panel, /Trial 1 <span class="run-dot" data-state="full".*Trial 2 <span class="run-dot" data-state="zero".*Trial 3 <span class="run-dot" data-state="error"/s);
  assert.match(panel, /class="back-button"[\s\S]*?<\/svg>All trials/);
  assert.ok(panel.includes('<code>bad</code>') && panel.includes('<code>good</code>') && panel.includes("The answer differs."));
  assert.ok(panel.indexOf('<code>bad</code>') < panel.indexOf('<code>good</code>'));
  assert.ok(panel.includes("Test passed.") && !panel.includes("Cost source:") && !panel.includes('prompt-disclosure') && !panel.includes('aria-label="Agent modes"'));
  assert.equal(spend(panel), "$0.20 · 7K tok · 8.0s");
  assert.ok(panel.includes('<h3>Checks <span>1/2</span></h3>'));
  // The checks follow the trial switcher, with no time box between them.
  assert.ok(!panel.includes(">Time<") && panel.indexOf('class="run-switcher"') < panel.indexOf('class="verifier-verdict"'));
  assert.ok(panel.indexOf('class="verifier-verdict"') < panel.indexOf('class="trajectory-links"'));
  assert.ok(panel.includes('href="https://example.com/run.json" target="_blank" rel="noreferrer">Open trajectory ↗'));
  const passed = renderToStaticMarkup(createElement(Detail, { data, selection: { ...selection, run: 1 }, onSelect: () => {} }));
  assert.match(passed, /<h1[^>]*>Trial 1\/3 <span class="trial-heading-score">100%<\/span><\/h1>/);
  assert.ok(passed.includes('<code>answer</code>') && passed.includes("The answer matches."));
  const errored = renderToStaticMarkup(createElement(Detail, { data, selection: { ...selection, run: 3 }, onSelect: () => {} }));
  assert.match(errored, /<h1[^>]*>Trial 3\/3 <span class="trial-heading-score">Not scored<\/span><\/h1>/);
  assert.ok(errored.includes("This trial ended in an error, so it is left out of the score."));
  assert.doesNotMatch(errored, /Sandbox stopped\.|class="verifier-verdict"/);
  const allRuns = renderToStaticMarkup(createElement(Detail, { data, selection: { ...selection, run: undefined }, onSelect: () => {} }));
  assert.ok(allRuns.includes('<table class="runs-table">') && allRuns.includes('prompt-disclosure'));
  assert.match(allRuns, /class="back-button"[\s\S]*?<\/svg>All pillars/);
});

test("trial links keep their task, mode, and list context and reject trials outside that selection", () => {
  const data = buildBoard([{ ...evaluation, modes: ["agent", "skills"] }], [row(), row({ trial: 2, ...failure }), row({ mode: "skills", trial: 3 })]);
  const selection = { evaluation: data.evaluations["units"], agent, mode: "agent" as const, pillar: "act" as const, fromList: true as const, run: 2 };
  const encoded = encodeSelection(selection);
  const input = { agent: '["model-a","agent-a","high"]', mode: "agent", pillar: "act", eval: "units", list: true, run: 2 };
  assert.deepEqual(JSON.parse(encoded), input);
  assert.deepEqual(decodeSelection(new URLSearchParams({ d: encoded }), data), selection);
  assert.deepEqual(JSON.parse(encodeSelection({ ...selection, run: 1 })), { ...input, run: 1 });
  assert.deepEqual(JSON.parse(encodeSelection({ ...selection, run: undefined })),
    { agent: '["model-a","agent-a","high"]', mode: "agent", pillar: "act", eval: "units", list: true });
  const decode = (value: unknown) => decodeSelection(new URLSearchParams({ d: JSON.stringify(value) }), data);
  for (const run of [0, 3, -1, 1.5, "2", null]) assert.equal(decode({ ...input, run }), null);
  assert.equal(decode({ ...input, mode: "skills" }), null);
  assert.equal(decode({ ...input, eval: undefined }), null);
});

test("older mode links land on the one board, whose Knowledge column shows the Model only score with an info icon", () => {
  const question: Eval = { ...evaluation, id: "knowledge-units", title: "Knowledge units", pillar: "knowledge", answer: true,
    modes: ["model-only", "agent"] };
  const data = buildBoard([{ ...evaluation, modes: ["agent", "skills"] }, question], [
    row(), row({ mode: "skills", ...failure }),
    // The bare model passes the question and the agent fails it. The board shows the bare model's score.
    row({ task_id: "knowledge-units", mode: "model-only", agent: null }),
    row({ task_id: "knowledge-units", ...failure }),
  ]);
  const render = (query: string) => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
  const html = render("");
  for (const query of ["mode=agent&evals=agent", "mode=skills&evals=skills", "mode=unknown&evals=unknown", "mode=internet&evals=internet",
    "mode=model-only&evals=model-only", "mode=vanilla&evals=vanilla"]) assert.equal(render(query), html);
  const top = html.slice(html.indexOf('id="leaderboard"'), html.indexOf('id="evals"'));
  const bottom = html.slice(html.indexOf('id="evals"'));
  assert.ok(top.includes('class="row-label">Configuration<small>'));
  assert.doesNotMatch(html, /role="radiogroup"|aria-label="Which (task )?results"/);
  assert.ok(top.includes("Knowledge, agent-a / model-a. 100%. Open details."));
  assert.ok(top.includes("Overall, agent-a / model-a. 100%. Open details."));
  assert.ok(bottom.includes("Knowledge units, agent-a / model-a. Task score 100%. Open details."));
  // The info icon sits beside the sort button, not inside it.
  assert.ok(top.includes('<span class="col-head"><button class="sort-button">Knowledge</button><button type="button" class="info-hint" aria-label="Knowledge: '
    + 'Knowledge scores come from direct LLM API calls (high reasoning, no tools or web access). Open a cell to compare bare model vs Agent."'));
  assert.ok(top.includes("Overall weights each pillar by its task count, up to 25. Knowledge scores come from direct LLM API calls "
    + "(high reasoning, no tools or web access). Open a Knowledge cell to compare bare model vs Agent. "));
});

test("the Knowledge drawer compares Model only with Agent for the pillar, each question, and each trial", () => {
  const question: Eval = { ...evaluation, id: "gas", title: "Gas", pillar: "knowledge" };
  const token: Eval = { ...evaluation, id: "token", title: "Token", pillar: "build", answer: false, modes: ["agent"] };
  const bare = { mode: "model-only" as const, agent: null, paid_by: "api_key" as const };
  const data = buildBoard([question, token], [
    row({ task_id: "gas", ...bare }), row({ task_id: "gas", ...bare, trial: 2, ...failure }),
    row({ task_id: "gas", trial: 1, paid_by: "plan" }),
    row({ task_id: "token", trial: 1, paid_by: "plan" }),
  ]);
  const detail = (selection: Omit<Selection, "agent" | "mode">) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent, mode: "agent", ...selection }, onSelect: () => {} }));
  const pillar = detail({ pillar: "knowledge" });
  assert.match(pillar, /<h1[^>]*>Knowledge<\/h1>/);
  // Knowledge comparison drawers omit the duplicated spend line and "Model only vs Agent" label from the header,
  // showing each mode's spend and score inside the two summary cards and an aligned Model only | Agent table.
  assert.equal(spend(pillar), undefined);
  assert.doesNotMatch(pillar, /Model only vs Agent|trial-legend|mode-compare-note/);
  assert.match(strip(pillar), /Model only\$0\.40 · 200 tok · 2 scored trials50%Agent\$0\.20 · 100 tok · 1 scored trial100%/);
  assert.match(pillar, /class="knowledge-table"[\s\S]*<th scope="col">Model only<\/th><th scope="col">Agent<\/th>[\s\S]*class="knowledge-open">Gas<\/button>[\s\S]*class="heat-pill"[^>]*>50%<\/span>[\s\S]*class="agent-pill" data-tone="full">100%<\/span>/);
  const task = detail({ pillar: "knowledge", evaluation: data.evaluations.gas, fromList: true });
  assert.equal(spend(task), undefined);
  assert.doesNotMatch(task, /mode-compare|Model only vs Agent/);
  assert.ok(task.includes('<pre>How many wei equal one ether?</pre>'));
  assert.deepEqual([...task.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]), ["Model only", "Agent"]);
  assert.match(strip(task), /Model only50%2 scored trials · \$0\.40 · 200 tok[\s\S]*Agent100%1 scored trial · \$0\.20 · 100 tok/);
  assert.equal((task.match(/class="run-open"/g) ?? []).length, 3);
  assert.match(task, /class="back-button"[\s\S]*?<\/svg>Knowledge/);
  // Viewing a Model only trial shows the bare model label (no harness) and its own API-key payment source even when the Agent row uses a subscription.
  const bareTrial = detail({ evaluation: data.evaluations.gas, run: 2, trialMode: "model-only" });
  assert.match(bareTrial, /<h1[^>]*>Trial 2\/2 <span class="trial-heading-score">0%<\/span><\/h1>.*API call · no tools · effort high.*<p class="muted">Model only<\/p>/s);
  assert.ok(!bareTrial.includes("agent-a"));
  assert.ok(bareTrial.includes("Paid by API key"));
  const agentTrial = detail({ evaluation: data.evaluations.gas, run: 1, trialMode: "agent" });
  assert.match(agentTrial, /<h1[^>]*>Trial 1\/1 <span class="trial-heading-score">100%<\/span><\/h1>.*agent-a · effort high.*<p class="muted">Agent<\/p>/s);
  assert.ok(agentTrial.includes("Paid by subscription"));
  // The Overall drawer keeps Build/Act/Security rows as-is and renders Knowledge with the aligned Model only | Agent table.
  assert.match(detail({}), /<h3>Knowledge<\/h3><table class="knowledge-table">[\s\S]*class="knowledge-open">Gas<\/button>[\s\S]*class="heat-pill"[^>]*>50%<\/span>[\s\S]*class="agent-pill" data-tone="full">100%<\/span>/);
  // Links name the trial's mode, a trial number only counts in its own mode, and trialMode is rejected on non-Knowledge tasks.
  const link = { evaluation: data.evaluations.gas, agent, mode: "agent" as const, run: 1, trialMode: "agent" as const };
  assert.deepEqual(decodeSelection(new URLSearchParams({ d: encodeSelection(link) }), data), { ...link, pillar: undefined, fromList: undefined });
  const decode = (value: object) => decodeSelection(new URLSearchParams({ d: JSON.stringify({ agent: agentKey(agent), mode: "agent", eval: "gas", ...value }) }), data);
  assert.equal(decode({ run: 2, trialMode: "model-only" })?.trialMode, "model-only");
  assert.equal(decode({ run: 2, trialMode: "agent" }), null);
  assert.equal(decode({ run: 2 }), null);
  assert.equal(decode({ run: 1 })?.trialMode, "agent");
  assert.equal(decode({ run: 1, trialMode: "skills" }), null);
  assert.equal(decode({ eval: "token", run: 1, trialMode: "agent" }), null);
  assert.equal(decode({ trialMode: "model-only" }), null);
});

test("details link directly to the trial trajectory and show its payment source", () => {
  const data = buildBoard([evaluation], [row({ trajectory_url: "https://example.com/trajectory.json" })]);
  const panel = renderToStaticMarkup(createElement(Detail, { data, selection: { evaluation, agent, mode: "agent", run: 1 }, onSelect: () => {} }));
  assert.ok(panel.includes('href="https://example.com/trajectory.json" target="_blank" rel="noreferrer">Open trajectory ↗'));
  assert.ok(panel.includes("Paid by API key"));
});

test("configurations show one agent logo beside the name, or one provider logo for model-only rows", () => {
  for (const [model, agent, provider, icon, label] of [
    ["anthropic/claude-opus-5-5", "claude-code", "claude", "claude-code"],
    ["anthropic/claude-fable-5-1", "claude-code", "claude", "claude-code", "Fable 5.1"],
    ["openai/gpt-6.1-sol", "codex", "openai", "codex", "GPT-6.1 Sol"],
    ["openai/gpt-6-astra", "codex", "openai", "codex", "GPT-6 Astra"],
    ["openai/gpt-6.2-astra", "codex", "openai", "codex", "GPT-6.2 Astra"],
    ["openai/gpt-6.3-astra", "codex", "openai", "codex", "GPT-6.3 Astra"],
    ["openai/gpt-6.2-sol", "codex", "openai", "codex", "GPT-6.2 Sol"],
    ["openrouter/moonshotai/kimi-k3.1-pro", "opencode", "openrouter", "opencode", "Kimi K3.1 Pro"],
    ["openrouter/z-ai/glm-5.3", "opencode", "openrouter", "opencode", "GLM 5.3"],
    ["openrouter/deepseek/deepseek-v4.1-flash-1017", "opencode", "openrouter", "opencode", "DeepSeek V4.1 Flash 1017"],
    ["openrouter/deepseek/deepseek-v4.1-flash-1214", "opencode", "openrouter", "opencode", "DeepSeek V4.1 Flash 1214"],
    ["openrouter/x-ai/grok-4.7", "opencode", "openrouter", "opencode", "Grok 4.7"],
    ["openrouter/google/gemini-4-argon", "opencode", "openrouter", "opencode", "Gemini 4 Argon"],
    ["openrouter/google/gemini-4-neon", "opencode", "openrouter", "opencode", "Gemini 4 Neon"],
    ["openrouter/amazon/ergo-1.0", "opencode", "openrouter", "opencode", "Ergo 1.0"],
  ]) {
    const html = renderToStaticMarkup(createElement(Configuration, { agent: { model, agent, effort: null }, cost: null, tokens: null, subscription: false }));
    assert.ok(html.match(/<b>([\s\S]*?)<\/b>/)?.[1].includes(`src="/logos/${icon}.svg"`));
    assert.equal((html.match(/<img /g) ?? []).length, 1);
    const bare = renderToStaticMarkup(createElement(Configuration, { agent: { model, agent: null, effort: null }, cost: null, tokens: null, subscription: false }));
    assert.ok(bare.match(/<b>([\s\S]*?)<\/b>/)?.[1].includes(`src="/logos/${provider}.svg"`));
    assert.equal((bare.match(/<img /g) ?? []).length, 1);
    if (label) {
      assert.ok(html.includes(` ${label}</b>`));
      assert.ok(bare.includes(label));
    }
  }
});

test("row parsing keeps long named-check reasons and reports malformed verdicts with a line number", () => {
  const reason = "The expected answer differs. ".repeat(60).trim();
  assert.equal(parseRows(JSON.stringify(row({ ...failure, checks: { answer: { passed: false, reason } } })), "results.jsonl", [evaluation])[0].checks.answer.reason, reason);
  assert.throws(() => parseRows(`\n${JSON.stringify(row({ status: "invalid" as Row["status"] }))}`, "results.jsonl", [evaluation]), /results.jsonl:2:.*[\s\S]*status/);
});

test("demo loading is explicit and produces scores from fixture rows and catalog", () => {
  const data = loadBoard({ ETHEVALS_DEMO: "1" });
  const cell = data.tables["model-only"].pillars.knowledge.evals.find((entry) => entry.id === "units")!
    .cells['["Demo model A",null,"high"]'];
  assert.deepEqual([data.demo, cell.passed, cell.total, cell.score], [true, 2, 3, 2 / 3]);
  // A Knowledge task's Agent rows fill the Knowledge group of the Agent table too.
  const agentCell = data.tables.agent.pillars.knowledge.evals.find((entry) => entry.id === "units")!
    .cells['["Demo model A","Demo agent A","high"]'];
  assert.deepEqual([agentCell.passed, agentCell.total], [2, 3]);
  assert.throws(() => loadBoard({ ETHEVALS_DEMO: "true" }), /ETHEVALS_DEMO must be 0 or 1/);
  assert.throws(() => loadBoard({ ETHEVALS_DEMO: "1", ETHEVALS_ROWS: "rows.jsonl" }), /Choose ETHEVALS_DEMO or ETHEVALS_ROWS/);
});

test("the board keeps a listed model and drops a retired model with a current task hash", () => {
  const rows = currentRows([row(), row({ model: "retired-model" })], {
    evals: [evaluation], skills_hash: "current-pack", n_attempts: 3, models: ["model-a"],
  });
  assert.deepEqual(rows.map((entry) => entry.model), ["model-a"]);
  const data = buildBoard([evaluation], rows);
  assert.deepEqual(data.tables.agent.agents, [agent]);
  const html = renderToStaticMarkup(createElement(Board, { data }));
  assert.ok(html.includes("agent-a / model-a. 100%. Open details."));
  assert.equal(html.includes("retired-model"), false);
});

test("the board shows a carried old row until its trial has a row on the current instruction", () => {
  const carriedTask = { ...evaluation, carried_instruction_hashes: ["old"] };
  const catalog = { evals: [carriedTask], skills_hash: "current-pack", n_attempts: 3, models: ["model-a"] };
  const shown = (rows: Row[]) => currentRows(rows, catalog).map((entry) => [entry.trial, entry.instruction_hash, entry.status]);
  // Trial 1 has only a carried row. Trial 2's current row, such as the carried copy a results PR adds,
  // wins over the old row even with a lower retry, an earlier checks generation, and an earlier date.
  assert.deepEqual(shown([
    row({ trial: 1, instruction_hash: "old", ...failure }),
    row({ trial: 2, instruction_hash: "old", retry: 2, checks_generation: 3, completed_at: "2026-12-01T00:00:00Z", ...failure }),
    row({ trial: 2, retry: 0, checks_generation: 0, completed_at: "2026-11-01T00:00:00Z" }),
  ]), [[2, "current", "passed"], [1, "old", "failed"]]);
  // An old instruction the task does not carry, or a carried one on another environment, stays hidden.
  assert.deepEqual(shown([
    row({ trial: 1, instruction_hash: "older" }),
    row({ trial: 2, instruction_hash: "old", environment_hash: "other" }),
  ]), []);
});

test("tile colors and drawer chips compare each score with the best in its column or task row", () => {
  const second = { ...agent, model: "model-b" }, third = { ...agent, model: "model-c" };
  const buildTask: Eval = { ...evaluation, id: "vault", title: "Vault", pillar: "build", answer: false, modes: ["agent"] };
  // Concepts/Units: model-a 100%, model-b 50%, model-c 0%, model-d error only.
  // Build/Vault:    model-a 50%,  model-b 75%, model-c 0%, model-d unrun.
  // Overall:        model-a 75%,  model-b 63%, model-c 0%, model-d error only.
  const data = buildBoard([evaluation, buildTask], [
    row(),
    row({ model: "model-b", trial: 1 }), row({ model: "model-b", trial: 2, ...failure }),
    row({ model: "model-c", ...failure }), row({ model: "model-d", ...error }),
    row({ task_id: buildTask.id, trial: 1 }), row({ task_id: buildTask.id, trial: 2, ...failure }),
    ...[1, 2, 3].map((trial) => row({ task_id: buildTask.id, model: "model-b", trial })),
    row({ task_id: buildTask.id, model: "model-b", trial: 4, ...failure }),
    row({ task_id: buildTask.id, model: "model-c", ...failure }),
  ]);
  const html = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams() }));
  const top = html.slice(html.indexOf('id="leaderboard"'), html.indexOf('id="evals"'));
  const bottom = html.slice(html.indexOf('id="evals"'));
  const tileFor = (section: string, label: string) => section.match(new RegExp(`<button class="(?:score|matrix)-cell"[^>]*aria-label="${label}[^>]*>`))?.[0];
  // Overall: gap 12 -> 100 * exp(-12 / 28) = 65.1. Build/Vault: gap 25 -> 100 * exp(-25 / 28) = 40.9.
  assert.match(tileFor(top, "Overall, agent-a / model-a\\.")!, /data-tone="leader"/);
  assert.match(tileFor(top, "Overall, agent-a / model-b\\.")!, /data-tone="trail" style="--heat:65.1%"/);
  assert.match(tileFor(top, "Overall, agent-a / model-c\\.")!, /data-tone="zero"/);
  assert.match(tileFor(top, "Overall, agent-a / model-d\\.")!, /data-empty="true"[^>]*No scored trials\./);
  assert.match(tileFor(top, "Build, agent-a / model-d\\.")!, /data-empty="true"[^>]*No trials yet\./);
  // model-b wins Build & Vault (75%) even while trailing on Overall (63%).
  assert.match(tileFor(top, "Build, agent-a / model-b\\.")!, /data-tone="leader"/);
  assert.match(tileFor(top, "Build, agent-a / model-a\\.")!, /data-tone="trail" style="--heat:40.9%"/);
  assert.match(tileFor(bottom, "Vault, agent-a / model-b\\.")!, /data-tone="leader"/);
  assert.match(tileFor(bottom, "Vault, agent-a / model-a\\.")!, /data-tone="trail" style="--heat:40.9%"/);
  assert.ok(bottom.includes('<span class="matrix-cell" data-empty="true" title="1 error. No scored trials.'));
  const vaultCell = (model: Agent) => data.tables.agent.pillars.build.evals[0].cells[agentKey(model)];
  const vaultPeers = peers(data.tables.agent.agents.map((value) => vaultCell(value).score));
  assert.equal(taskHint(vaultCell(second), vaultPeers).split("\n")[0], "Best on this task");
  assert.equal(taskHint(vaultCell(agent), vaultPeers).split("\n")[0], "\u221225 pts · best 75%");
  const vaultChip = (model: Agent) => renderToStaticMarkup(createElement(Detail, { data, selection: { agent: model, mode: "agent", pillar: "build" }, onSelect: () => {} }))
    .match(/<span class="heat-chip".*?<\/small><\/span>/)?.[0];
  assert.equal(vaultChip(second), '<span class="heat-chip" data-empty="false" data-tone="leader"><span>75%</span><small class="heat-best">best</small></span>');
  assert.equal(vaultChip(agent), '<span class="heat-chip" data-empty="false" data-tone="trail" style="--heat:40.9%"><span>50%</span><small class="heat-best">best 75%</small></span>');
  assert.equal(vaultChip(third), '<span class="heat-chip" data-empty="false" data-tone="zero"><span>0%</span><small class="heat-best">best 75%</small></span>');
});
