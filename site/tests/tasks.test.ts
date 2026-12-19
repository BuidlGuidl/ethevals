import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test, { type TestContext } from "node:test";
import { TaskList, Tasks } from "../app/evals/tasks";
import { loadTaskCatalog } from "../src/load";

function taskCatalog(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ethevals-tasks-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, ".catalog"));
  const entries = [
    { id: "supply-tokens", pillar: "act", topic: "lending", instruction: "Supply tokens.\nKeep the receipt." },
    { id: "zebra-vault", pillar: "build", topic: "lending", stack: ["contracts"], instruction: "Build a vault." },
    { id: "units", pillar: "knowledge", topic: "solidity-evm", instruction: "Name a unit." },
    { id: "alpha-token", pillar: "build", topic: "tokens", stack: ["frontend"], instruction: "Build a token." },
    { id: "fees", pillar: "knowledge", topic: "solidity-evm", instruction: "Explain fees." },
  ].map((entry) => ({ hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", description: "A task.",
    modes: entry.pillar === "knowledge" ? ["model-only", "agent"] : ["agent"], answer: entry.pillar === "knowledge", ...entry }));
  writeFileSync(path.join(root, ".catalog/catalog.json"), JSON.stringify({ skills_hash: "pack", n_attempts: 3, models: [], tasks: entries }));
  return loadTaskCatalog({ ETHEVALS_ROWS: "missing-results.jsonl" }, root);
}

function buttons(html: string, label: string) {
  const group = html.split(`aria-label="${label}">`)[1].split("</div>")[0];
  return [...group.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attributes, content]) => ({
    text: content.replace(/<[^>]+>/g, ""),
    pressed: attributes.includes('aria-pressed="true"'),
    disabled: attributes.includes('disabled=""'),
  }));
}

function titles(html: string) {
  return [...html.matchAll(/class="task-title">([^<]+)/g)].map((match) => match[1]);
}

test("the Tasks page renders catalog counts, titles, badges, instructions, and README links without results", (t) => {
  const catalog = taskCatalog(t);
  const html = renderToStaticMarkup(createElement(Tasks, { tasks: catalog.evals }));
  assert.deepEqual(buttons(html, "Filter by mode").map((button) => [button.text, button.pressed]),
    [["All", true], ["Agent", false], ["Model only", false]]);
  assert.deepEqual(buttons(html, "Filter by pillar"), [
    { text: "Total tasks5", pressed: true, disabled: false },
    { text: "Build2", pressed: false, disabled: false },
    { text: "Act1", pressed: false, disabled: false },
    { text: "Security0", pressed: false, disabled: false },
    { text: "Knowledge2", pressed: false, disabled: false },
  ]);
  assert.deepEqual(buttons(html, "Filter by topic"), [
    { text: "Lending 2", pressed: false, disabled: false },
    { text: "Tokens 1", pressed: false, disabled: false },
    { text: "Solidity &amp; EVM 2", pressed: false, disabled: false },
  ]);
  assert.ok(html.includes('<p role="status">5 tasks</p>'));
  assert.ok(!html.includes("Clear filters"));
  const rows = [...html.matchAll(/<details class="task-row">(.*?)<\/details>/gs)].map((match) => match[1]);
  assert.deepEqual(rows.map((row) => row.match(/class="task-title">([^<]+)/)?.[1]),
    ["Alpha token", "Zebra vault", "Supply tokens", "Fees", "Units"]);
  assert.deepEqual(rows.map((row) => [...row.matchAll(/class="badge[^"]*">([^<]+)/g)].map((match) => match[1])),
    [["Build", "Tokens", "Frontend", "Agent"], ["Build", "Lending", "Contracts", "Agent"], ["Act", "Lending", "Agent"],
      ["Knowledge", "Solidity &amp; EVM", "Agent", "Model only"], ["Knowledge", "Solidity &amp; EVM", "Agent", "Model only"]]);
  // Knowledge badges reuse the stylesheet's Concepts color.
  assert.match(html, /<span class="badge pillar-concepts">Knowledge<\/span>/);
  for (const instruction of ["Explain fees.", "Name a unit.", "Build a token.", "Build a vault.", "Supply tokens. Keep the receipt."]) {
    assert.ok(html.includes(`<pre>${instruction}</pre>`));
  }
  for (const id of ["fees", "units", "alpha-token", "zebra-vault", "supply-tokens"]) {
    assert.ok(html.includes(`href="https://github.com/BuidlGuidl/ethevals/blob/main/tasks/${id}/README.md" target="_blank" rel="noreferrer">README on GitHub ↗</a>`));
  }
});

test("the Tasks page renders zero counts and an empty state from an empty catalog", () => {
  const html = renderToStaticMarkup(createElement(Tasks, { tasks: [] }));
  assert.deepEqual(buttons(html, "Filter by pillar").map((button) => button.text), ["Total tasks0", "Build0", "Act0", "Security0", "Knowledge0"]);
  assert.ok(html.includes("No tasks yet."));
});

test("Security and Knowledge can share a topic and link to their own folders", (t) => {
  const [base] = taskCatalog(t).evals;
  const tasks = [
    { ...base, id: "reentrancy", title: "Reentrancy", pillar: "knowledge" as const, topic: "lending" as const },
    { ...base, id: "audit-cap-labs", title: "Audit CAP Labs", pillar: "security" as const, topic: "lending" as const },
  ];
  const html = renderToStaticMarkup(createElement(TaskList, { tasks, query: new URLSearchParams("pillar=security&topic=lending") }));
  assert.deepEqual(titles(html), ["Audit CAP Labs"]);
  assert.match(html, /tasks\/audit-cap-labs\/README.md/);
  assert.doesNotMatch(html, /Filter by domain|Filter by stack/);
  const questions = renderToStaticMarkup(createElement(TaskList, { tasks, query: new URLSearchParams("pillar=knowledge&topic=lending") }));
  assert.deepEqual(titles(questions), ["Reentrancy"]);
  assert.match(questions, /tasks\/reentrancy\/README.md/);
});

test("a shared pillar and topic URL renders matching tasks and counts for each filter", (t) => {
  const html = renderToStaticMarkup(createElement(TaskList, { tasks: taskCatalog(t).evals,
    query: new URLSearchParams("pillar=build&topic=lending") }));
  assert.deepEqual(titles(html), ["Zebra vault"]);
  assert.deepEqual(buttons(html, "Filter by pillar"), [
    { text: "Total tasks2", pressed: false, disabled: false },
    { text: "Build1", pressed: true, disabled: false },
    { text: "Act1", pressed: false, disabled: false },
    { text: "Security0", pressed: false, disabled: false },
    { text: "Knowledge0", pressed: false, disabled: false },
  ]);
  assert.deepEqual(buttons(html, "Filter by topic"), [
    { text: "Lending 1", pressed: true, disabled: false },
    { text: "Tokens 1", pressed: false, disabled: false },
    { text: "Solidity &amp; EVM 0", pressed: false, disabled: true },
  ]);
  assert.ok(html.includes('<p role="status">1 task</p>'));
  assert.ok(html.includes(">Clear filters</button>"));
});

test("a pillar URL keeps every topic visible and disables a topic without matching tasks", (t) => {
  const html = renderToStaticMarkup(createElement(TaskList, { tasks: taskCatalog(t).evals,
    query: new URLSearchParams("pillar=act") }));
  assert.deepEqual(titles(html), ["Supply tokens"]);
  assert.deepEqual(buttons(html, "Filter by topic"), [
    { text: "Lending 1", pressed: false, disabled: false },
    { text: "Tokens 0", pressed: false, disabled: true },
    { text: "Solidity &amp; EVM 0", pressed: false, disabled: true },
  ]);
  assert.deepEqual(buttons(html, "Filter by pillar").map((button) => [button.text, button.pressed]),
    [["Total tasks5", false], ["Build2", false], ["Act1", true], ["Security0", false], ["Knowledge2", false]]);
});

test("a topic URL counts its tasks in each pillar", (t) => {
  const html = renderToStaticMarkup(createElement(TaskList, { tasks: taskCatalog(t).evals,
    query: new URLSearchParams("topic=lending") }));
  assert.deepEqual(titles(html), ["Zebra vault", "Supply tokens"]);
  assert.deepEqual(buttons(html, "Filter by pillar").map((button) => button.text),
    ["Total tasks2", "Build1", "Act1", "Security0", "Knowledge0"]);
  assert.deepEqual(buttons(html, "Filter by topic").map((button) => [button.text, button.pressed]),
    [["Lending 2", true], ["Tokens 1", false], ["Solidity &amp; EVM 2", false]]);
});

test("older concepts and questions pillar URLs open the Knowledge pillar", (t) => {
  const tasks = taskCatalog(t).evals;
  for (const pillar of ["concepts", "questions"]) {
    const html = renderToStaticMarkup(createElement(TaskList, { tasks, query: new URLSearchParams({ pillar }) }));
    assert.deepEqual(titles(html), ["Fees", "Units"]);
  }
});

test("unknown URL filters leave the full catalog visible", (t) => {
  const html = renderToStaticMarkup(createElement(TaskList, { tasks: taskCatalog(t).evals,
    query: new URLSearchParams("pillar=other&topic=Unknown") }));
  assert.deepEqual(titles(html), ["Alpha token", "Zebra vault", "Supply tokens", "Fees", "Units"]);
  assert.equal(buttons(html, "Filter by pillar")[0].pressed, true);
  assert.ok(!html.includes("Clear filters"));
});

test("valid URL filters with no shared tasks show an empty result and can be cleared", (t) => {
  const html = renderToStaticMarkup(createElement(TaskList, { tasks: taskCatalog(t).evals,
    query: new URLSearchParams("pillar=act&topic=tokens") }));
  assert.deepEqual(titles(html), []);
  assert.ok(html.includes('<p role="status">0 tasks</p>'));
  assert.ok(html.includes("No tasks match these filters."));
  assert.ok(html.includes(">Clear filters</button>"));
});

test("the mode filter narrows the catalog to Agent or Model only tasks and reads older mode names", (t) => {
  const tasks = taskCatalog(t).evals;
  const [, , units] = tasks;
  // A question that runs only in Model only.
  tasks.push({ ...units, id: "blob-fees", title: "Blob fees", modes: ["model-only"] });
  const render = (query: string) => renderToStaticMarkup(createElement(TaskList, { tasks, query: new URLSearchParams(query) }));
  assert.deepEqual(titles(render("")), ["Alpha token", "Zebra vault", "Supply tokens", "Blob fees", "Fees", "Units"]);
  for (const query of ["mode=agent", "mode=internet"]) {
    const html = render(query);
    assert.deepEqual(titles(html), ["Alpha token", "Zebra vault", "Supply tokens", "Fees", "Units"]);
    assert.deepEqual(buttons(html, "Filter by mode").map((button) => button.pressed), [false, true, false]);
    // Knowledge questions run in Agent mode too, so Agent keeps all four pillar cards.
    assert.deepEqual(buttons(html, "Filter by pillar").map((button) => [button.text, button.pressed]),
      [["Total tasks5", true], ["Build2", false], ["Act1", false], ["Security0", false], ["Knowledge2", false]]);
    assert.ok(html.includes(">Clear filters</button>"));
  }
  for (const query of ["mode=model-only", "mode=vanilla"]) {
    const html = render(query);
    assert.deepEqual(titles(html), ["Blob fees", "Fees", "Units"]);
    assert.deepEqual(buttons(html, "Filter by mode").map((button) => button.pressed), [false, false, true]);
    // Every Model only task is a Knowledge question, so the pillar cards and stack filter go away.
    assert.doesNotMatch(html, /aria-label="Filter by pillar"|aria-label="Filter by stack"/);
    assert.deepEqual(buttons(html, "Filter by topic").map((button) => button.text), ["Solidity &amp; EVM 3"]);
    assert.ok(html.includes('<p role="status">3 tasks</p>') && html.includes(">Clear filters</button>"));
  }
  assert.match(render(""), /class="task-title">Blob fees<\/span><span class="task-badges"><span class="badge pillar-concepts">Knowledge<\/span><span class="badge">Solidity &amp; EVM<\/span><span class="badge">Model only<\/span><\/span>/);
});

test("stack filters cover every Agent pillar, and each filter counts with the others applied", (t) => {
  const tasks = taskCatalog(t).evals;
  const [base] = tasks;
  tasks.push({ ...base, id: "sell-eth", title: "Sell eth", pillar: "act", topic: "tokens", stack: ["scripts"] },
    { ...base, id: "audit-vault", title: "Audit vault", pillar: "security", topic: "lending", stack: ["contracts"] });
  const render = (query: string) => renderToStaticMarkup(createElement(TaskList, { tasks, query: new URLSearchParams(query) }));
  const contracts = render("stack=contracts");
  assert.deepEqual(titles(contracts), ["Zebra vault", "Audit vault"]);
  assert.deepEqual(buttons(contracts, "Filter by pillar").map((button) => button.text),
    ["Total tasks2", "Build1", "Act0", "Security1", "Knowledge0"]);
  assert.deepEqual(buttons(contracts, "Filter by stack"), [
    { text: "Contracts 2", pressed: true, disabled: false },
    { text: "Frontend 1", pressed: false, disabled: false },
    { text: "Backend 0", pressed: false, disabled: true },
    { text: "Scripts 1", pressed: false, disabled: false },
  ]);
  assert.deepEqual(buttons(contracts, "Filter by topic").map((button) => [button.text, button.disabled]),
    [["Lending 2", false], ["Tokens 0", true], ["Solidity &amp; EVM 0", true]]);
  const scripts = render("pillar=act&stack=scripts");
  assert.deepEqual(titles(scripts), ["Sell eth"]);
  assert.deepEqual(buttons(scripts, "Filter by stack").map((button) => [button.text, button.pressed, button.disabled]),
    [["Contracts 0", false, true], ["Frontend 0", false, true], ["Backend 0", false, true], ["Scripts 1", true, false]]);
  assert.deepEqual(titles(render("pillar=security&stack=contracts&topic=lending")), ["Audit vault"]);
  // Each pillar card count matches the exact list rendered when that pillar is selected with the stack kept.
  for (const [query, expected] of [
    ["pillar=build&stack=contracts", ["Zebra vault"]],
    ["pillar=act&stack=contracts", []],
    ["pillar=security&stack=contracts", ["Audit vault"]],
    ["pillar=knowledge&stack=contracts", []],
  ] as const) {
    assert.deepEqual(titles(render(query)), expected);
  }
  // Knowledge has no stack, so Model only and plain Knowledge views hide the stack filter, and Model only ignores a stack link.
  assert.doesNotMatch(render("pillar=knowledge"), /aria-label="Filter by stack"/);
  const bareWithStack = render("mode=model-only&stack=contracts");
  assert.doesNotMatch(bareWithStack, /aria-label="Filter by stack"/);
  assert.deepEqual(titles(bareWithStack), ["Fees", "Units"]);
});

test("the catalog loader selects demo tasks and rejects an unknown topic, an unknown stack, a retired pillar, or no pillar", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ethevals-task-demo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "demo"));
  const file = path.join(root, "demo/catalog.json");
  const task = { id: "send-token", hash: "demo", instruction_hash: "demo", environment_hash: "demo", checks_hash: "demo", pillar: "act", answer: false, description: "Send a token.",
    instruction: "Send one token.", modes: ["agent"], topic: "tokens" };
  writeFileSync(file, JSON.stringify({ skills_hash: "pack", n_attempts: 3, models: [], tasks: [task] }));
  assert.deepEqual(loadTaskCatalog({ ETHEVALS_DEMO: "1" }, root).evals,
    [{ ...task, title: "Send token" }]);
  for (const change of [{ topic: "Tokens" }, { stack: ["pages"] }, { pillar: "concepts" }, { pillar: undefined }]) {
    writeFileSync(file, JSON.stringify({ skills_hash: "pack", n_attempts: 3, models: [], tasks: [{ ...task, ...change }] }));
    assert.throws(() => loadTaskCatalog({ ETHEVALS_DEMO: "1" }, root), /cannot load task catalog/);
  }
});

test("the catalog loader uses only the pillar, topic, and stack from the catalog", (t) => {
  const tags = Object.fromEntries(taskCatalog(t).evals.map(({ id, pillar, topic, stack }) => [id, [pillar, topic, stack]]));
  assert.deepEqual(tags["zebra-vault"], ["build", "lending", ["contracts"]]);
  assert.deepEqual(tags.fees, ["knowledge", "solidity-evm", undefined]);
});
