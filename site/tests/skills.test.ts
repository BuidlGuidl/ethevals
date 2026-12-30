import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SkillsComparison } from "../app/skills/skills";
import { SkillsDetail, SkillsScope, skillsSelection } from "../components/skills-drawer";
import { trialDetails } from "../components/task-detail";
import { TooltipProvider } from "../components/ui/tooltip";
import { agentKey, buildBoard, type Eval, type Row } from "../src/board";
import { cellAt, readMatrix, skillsFolder } from "../src/payload";
import { encodeSelection, type Selection } from "../src/selection";
import type { Outcome } from "../src/skills";
import { splitSkills } from "../src/split";

// Two models on two Knowledge questions and one Build task, once in each mode.
const quiz: Eval = {
  id: "gas", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", title: "Gas",
  pillar: "knowledge", answer: true, topic: "solidity-evm", description: "Know gas costs.",
  instruction: "What does a cold SLOAD cost?", modes: ["agent", "skills"],
};
const units: Eval = { ...quiz, id: "units", title: "Units" };
const token: Eval = { ...quiz, id: "token", title: "Token", pillar: "build", answer: false, topic: "tokens",
  instruction: "Write the token contract.", checks: { mints: "gate", rounds_down: "judgment" } };
const open = { model: "openrouter/deepseek/deepseek-v4.1-flash-1214", harness: "opencode", effort: "high" };
const closed = { model: "openai/gpt-6.3-astra", harness: "codex", effort: "high" };

const row = (task: Eval, agent: typeof open, mode: "agent" | "skills", checks: Record<string, boolean>): Row => ({
  schema_version: 8, task_id: task.id, task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current",
  skills_hash: mode === "skills" ? "bundle-hash" : null, ...agent, mode, trial: 1, status: Object.values(checks).every(Boolean) ? "passed" : "failed",
  checks: Object.fromEntries(Object.entries(checks).map(([name, passed]) => [name, { passed, reason: `${mode} ${name} ${passed ? "held" : "broke"}.` }])),
  error_kind: null, error_reason: null, total_tokens: 100, model_cost_usd: mode === "skills" ? 0.5 : 0.25, judge_cost_usd: 0, paid_by: "api_key",
  judge: null, judge_paid_by: null, cost_source: "harbor", total_seconds: 12.5, working_seconds: 10,
  trajectory_url: `https://hub.harborframework.com/jobs/${mode}/trials/${task.id}`, limit: null,
});
const board = buildBoard([quiz, units, token], [
  row(quiz, open, "agent", { answer: false }), row(quiz, open, "skills", { answer: true }),
  row(units, open, "agent", { answer: true }), row(units, open, "skills", { answer: true }),
  row(token, open, "agent", { mints: true, rounds_down: false }), row(token, open, "skills", { mints: false, rounds_down: true }),
  row(quiz, closed, "agent", { answer: true }), row(quiz, closed, "skills", { answer: true }),
  row(units, closed, "agent", { answer: true }), row(units, closed, "skills", { answer: false }),
  row(token, closed, "agent", { mints: true, rounds_down: true }), row(token, closed, "skills", { mints: true, rounds_down: true }),
], false, 1);
const { shell, files } = splitSkills({ board, skillsHash: "bundle-hash", boardTrials: 1 });
const fetched = readMatrix(JSON.parse(files[shell.matrix]), skillsFolder)!;

const page = (query = "", loaded = true) => renderToStaticMarkup(createElement(SkillsComparison, {
  shell, loaded: { board: loaded ? fetched : undefined, state: loaded ? "ready" : "loading", retry: () => {} }, query: new URLSearchParams(query),
}));
const labels = (html: string, name: string) => [...html.matchAll(new RegExp(`class="${name}"[^>]*aria-label="([^"]*)"`, "g"))].map((match) => match[1]);
const text = (html: string) => html.replaceAll(/<!-- -->|<[^>]+>/g, "");

test("the scorecard compares both modes with the board's weights before any file loads", () => {
  const html = page("", false), deepSeek = "OpenCode / DeepSeek V4.1 Flash 1214", astra = "Codex / GPT-6.3 Astra";
  // Knowledge counts twice as much as Build: it has two of the three tasks. The failed gate check zeroes the open model's Build.
  assert.deepEqual(labels(html, "skills-score"), [
    `Overall, ${deepSeek}. Agent 50.0%, Agent + Skills 66.7%, +16.7pp. Open details.`,
    `Knowledge, ${deepSeek}. Agent 50.0%, Agent + Skills 100.0%, +50.0pp. Open details.`,
    `Build, ${deepSeek}. Agent 50.0%, Agent + Skills 0.0%, −50.0pp. Open details.`,
    `Cost, ${deepSeek}. Agent $0.75, Agent + Skills $1.50, +100%.`,
    `Overall, ${astra}. Agent 100.0%, Agent + Skills 66.7%, −33.3pp. Open details.`,
    `Knowledge, ${astra}. Agent 100.0%, Agent + Skills 50.0%, −50.0pp. Open details.`,
    `Build, ${astra}. Agent 100.0%, Agent + Skills 100.0%, 0.0pp. Open details.`,
    `Cost, ${astra}. Agent $0.75, Agent + Skills $1.50, +100%.`,
  ]);
  const order = ["Open-weight models", "DeepSeek V4.1 Flash 1214", "Frontier models", "GPT-6.3 Astra"].map((name) => html.indexOf(name));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(text(html).includes("3 tasks (Knowledge, Build) · 2 models · 12 trials, 1 per task, model and mode · Act not run yet · Security not run yet."));
  assert.ok(text(html).includes("n = 1 per task and mode, so small changes can be noise. Cost adds up the same number of trials in both modes. Click"));
  // An unknown bundle shows its hash and claims no source.
  assert.ok(text(html).includes("Skills: hash bundle-hash") && !html.includes("austintgriffith"));
});

test("a page with more trials for some models says where, and that the main board counts fewer", () => {
  const twice = [1, 2].flatMap((trial) => (["agent", "skills"] as const).map((mode) => ({ ...row(token, closed, mode, { mints: true, rounds_down: trial === 1 }), trial })));
  const mixed = buildBoard([quiz, token], [...twice, ...[open, closed].flatMap((agent) => (["agent", "skills"] as const).map((mode) => row(quiz, agent, mode, { answer: true }))),
    row(token, open, "agent", { mints: true, rounds_down: true }), row(token, open, "skills", { mints: true, rounds_down: true })]);
  const html = text(renderToStaticMarkup(createElement(SkillsComparison, { shell: splitSkills({ board: mixed, skillsHash: "bundle-hash", boardTrials: 1 }).shell,
    loaded: { board: undefined, state: "loading", retry: () => {} }, query: new URLSearchParams() })));
  assert.ok(html.includes("2 models · 10 trials, 1–2 per task, model and mode ·"));
  assert.ok(html.includes("n = 1 per task and mode (2 on Build for GPT-6.3 Astra), so small changes can be noise. The main board counts at most 1 per task, so"));
  // Pillars where the same models have more trials are named together.
  const both = buildBoard([quiz, token], [token, quiz].flatMap((task) => [open, closed].flatMap((agent) => (agent === open ? [1] : [1, 2]).flatMap((trial) =>
    (["agent", "skills"] as const).map((mode) => ({ ...row(task, agent, mode, task === quiz ? { answer: true } : { mints: true, rounds_down: true }), trial }))))));
  assert.ok(text(renderToStaticMarkup(createElement(SkillsComparison, { shell: splitSkills({ board: both, skillsHash: "bundle-hash", boardTrials: 2 }).shell,
    loaded: { board: undefined, state: "loading", retry: () => {} }, query: new URLSearchParams() }))).includes("n = 1 per task and mode (2 on Knowledge and Build for GPT-6.3 Astra), so"));
});

test("the task filters combine pillar and change, and each count shows what its button would list", () => {
  const listed = (query: string) => [...page(query).matchAll(/class="eval-title">([^<]*)</g)].map((match) => match[1]);
  assert.deepEqual(listed(""), ["Gas", "Units", "Token"]);
  assert.deepEqual(listed("change=gains"), ["Gas"]);
  assert.deepEqual(listed("change=drops"), ["Units", "Token"]);
  assert.deepEqual(listed("change=changed"), ["Gas", "Units", "Token"]);
  assert.deepEqual(listed("change=drops&pillar=knowledge"), ["Units"]);
  const buttons = (html: string) => [...html.matchAll(/<button type="button" class="badge"[^>]*>(.*?)<\/button>/g)].map((match) => text(match[1]));
  const filtered = ["Knowledge 1", "Build 1", "All 2", "Gains 1", "Drops 1", "Changed 2"];
  // The counts come with the page, so they do not move when the scores arrive.
  for (const loaded of [false, true]) assert.deepEqual(buttons(page("change=drops&pillar=knowledge", loaded)), filtered);
  assert.ok(page("change=gains&pillar=build").includes("No tasks match these filters."));
});

const link = (value: object) => skillsSelection(new URLSearchParams({ d: JSON.stringify({ agent: agentKey(open), mode: "skills", ...value }) }), fetched);

test("a scorecard link opens the tasks behind Overall or a pillar, filtered by how each one moved", () => {
  const scope = (selection: Selection, filter?: Outcome) => renderToStaticMarkup(createElement(TooltipProvider, null,
    createElement(SkillsScope, { selection, shell, data: fetched, filter, onFilter: () => {}, onTask: () => {} })));
  const parts = (html: string) => ({
    title: text(html.match(/<h1[^>]*>(.*?)<\/h1>/)![1]),
    banner: [...html.matchAll(/<div class="uplift-(?:side|bridge)[^>]*>(.*?)<\/div>/g)].map((match) => text(match[1])),
    pills: [...html.matchAll(/<button type="button"[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g)].map((match) => text(match[2]) + (match[1] === "true" ? "*" : "")),
    list: [...html.matchAll(/<h3>(.*?)<\/h3>|<button type="button" class="eval-list-row"[^>]*>(.*?)<\/button>/g)].map((match) => match[1] ?? text(match[2])),
  });
  // The same numbers as the scorecard's, then every task under its pillar.
  assert.deepEqual(parts(scope(link({})!)), {
    title: "Overall",
    banner: ["Agent50.0%$0.75 · 300 tok", "+16.7ppSkills uplift ", "Agent + Skills66.7%$1.50 · 300 tok"],
    pills: ["All 3*", "Gained 1", "Dropped 1", "Unchanged 1"],
    list: ["Knowledge", "GasgasAgent$0.25 · 100 tok0%+ Skills$0.50 · 100 tok100%+100pp", "UnitsunitsAgent$0.25 · 100 tok100%+ Skills$0.50 · 100 tok100%0pp",
      "Build", "TokentokenAgent$0.25 · 100 tok50%+ Skills$0.50 · 100 tok0%−50pp"],
  });
  const build = parts(scope(link({ pillar: "build" })!));
  assert.deepEqual([build.title, build.banner[1], build.pills, build.list.length], ["Build", "−50.0ppSkills uplift ", ["All 1*", "Dropped 1"], 1]);
  const shown = (filter: Outcome) => parts(scope(link({})!, filter)).list.map((item) => item.slice(0, 5));
  assert.deepEqual([shown("gained"), shown("dropped"), shown("unchanged")], [["Knowl", "Gasga"], ["Build", "Token"], ["Knowl", "Units"]]);
  assert.deepEqual(parts(scope(link({})!, "dropped")).pills, ["All 3", "Gained 1", "Dropped 1*", "Unchanged 1"]);
  // Security has no pair, so nothing can open it.
  assert.equal(link({ pillar: "security" }), null);
});

test("a task opened from a list names the list it goes back to, and one opened from the table does not", () => {
  const drawer = (selection: Selection) => renderToStaticMarkup(createElement(TooltipProvider, null,
    createElement(SkillsDetail, { selection, shell, data: fetched, onTask: () => {}, onBack: () => {} })));
  const backTo = (list: object) => {
    const task = encodeSelection({ ...link(list)!, evaluation: fetched.evaluations.token, fromList: true });
    return text(drawer(skillsSelection(new URLSearchParams({ d: task }), fetched)!).match(/class="back-button">(.*?)<\/button>/)![1]);
  };
  assert.deepEqual([backTo({}), backTo({ pillar: "build" })], ["Back to Overall", "Back to Build"]);
  assert.ok(!drawer(link({ eval: "token" })!).includes("back-button"));
});

test("the drawer shows both modes' trials, checks, and trajectories from one file", async (t: TestContext) => {
  const d = JSON.stringify({ agent: agentKey(open), mode: "skills", eval: "token" });
  const selection = skillsSelection(new URLSearchParams({ d }), fetched)!;
  assert.equal(skillsSelection(new URLSearchParams({ d: d.replace("skills", "agent") }), fetched), null);
  const drawer = () => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SkillsDetail, { selection, shell, data: fetched, onTask: () => {}, onBack: () => {} })));
  const waiting = drawer();
  assert.ok(waiting.includes("Write the token contract.") && waiting.includes("Loading the checks…") && waiting.includes("−50pp"));
  assert.ok(!waiting.includes("hub.harborframework.com"));

  const [before, after] = (["agent", "skills"] as const).map((mode) => cellAt(fetched, { mode, id: "token", key: agentKey(open) })!.detailPath!);
  assert.equal(before, after);
  t.mock.method(globalThis, "fetch", async (path: string) => new Response(files[path]));
  await trialDetails.load(after);
  const html = drawer();
  assert.deepEqual([...html.matchAll(/href="([^"]*)"[^>]*aria-label="([^"]*)"/g)].map((match) => match.slice(1)), [
    ["https://hub.harborframework.com/jobs/agent/trials/token", "Agent, trial 1: open trajectory"],
    ["https://hub.harborframework.com/jobs/skills/trials/token", "Agent + Skills, trial 1: open trajectory"],
  ]);
  const checks = html.split('<details class="skills-check"').slice(1).map((part) => [part.match(/<code>([a-z_]*)/)![1], part.match(/data-changed="(\w+)"/)![1],
    ...[...part.matchAll(/<p>([^<]*)<\/p>/g)].map((match) => match[1])]);
  assert.deepEqual(checks, [
    ["mints", "true", "agent mints held.", "skills mints broke."],
    ["rounds_down", "true", "agent rounds_down broke.", "skills rounds_down held."],
  ]);
});
