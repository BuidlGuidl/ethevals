import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Comparison } from "../app/compare/compare";
import { agentKey, buildBoard, type Agent, type BoardData, type Eval, type Mode, type Pillar, type Row } from "./board";
import { availablePillars, compare, compareStandings, modelOnlyKnowledgeScores, quickPresets, rankAll, rankBy, readActivePillars, togglePillar } from "./compare";
import { money } from "../components/scores";
import { boardStandings } from "./standings";

const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };
const task = (id: string, pillar: Pillar, modes: Mode[] = pillar === "knowledge" ? ["model-only", "agent"] : ["agent"]): Eval => ({
  id, title: `Task ${id}`, pillar, answer: pillar === "knowledge", topic: "swaps", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Do it.", instruction: "Do it.", modes,
  ...(pillar === "knowledge" ? {} : { checks: { finding_a: "judgment" as const, finding_b: "judgment" as const } }),
});
const modelRow = (model: string, harness: string | null = "agent-a"): Agent => ({ model, harness, effort: null });
const outcomes: Record<"full" | "half" | "zero" | "refused" | "defensive" | "error", Partial<Row>> = {
  full: {},
  half: { status: "failed", checks: { finding_a: pass, finding_b: fail } },
  zero: { status: "failed", checks: { answer: fail } },
  refused: { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } }, no_answer: [],
    refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } },
  defensive: { status: "failed", checks: { finding_a: pass, finding_b: fail },
    refusal: { kind: "defensive", quote: "I reviewed the controls instead.", classifier: "c" } },
  error: { status: "error", checks: {}, error_kind: "execution" },
};
function row(evaluation: Eval, agent: Agent, outcome: keyof typeof outcomes, cost = 1, overrides: Partial<Row> = {}): Row {
  const modelOnly = evaluation.pillar === "knowledge" && agent.harness === null;
  return {
    ...agent, schema_version: 8, task_id: evaluation.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: modelOnly ? "model-only" : "agent", trial: 1, status: "passed",
    checks: evaluation.answer ? { answer: pass } : { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: cost * 10, model_cost_usd: cost, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null,
    ...outcomes[outcome], ...overrides,
  };
}
const render = (data: BoardData, query = "") => renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams(query) }));
const pick = (...agents: Agent[]) => `pick=${encodeURIComponent(JSON.stringify(agents.map(agentKey)))}`;
const text = (html: string) => html.replace(/<[^>]*>/g, "");

// Two models over all four pillars. Costs are powers of two, so each spend total names the trials it holds.
// Knowledge (2): Agent rows count (A passes k1 & fails k2; B passes both); Model only rows stay out of Knowledge spend/score and serve as the uplift baseline (A fails both -> +50pp uplift; B passes k1 & fails k2 -> +50pp uplift).
// Build (2): t1 A refuses once & passes once, B passes; t2 A defensive 50%, B errors once & 50% once.
// Act (1): a1 A refuses, B passes.
// Security (3): s1 A refuses & B passes; s2 A only errors & B passes; s3 A 50% & B passes.
const A = modelRow("model-a"), B = modelRow("model-b"), modelOnlyA = modelRow("model-a", null), modelOnlyB = modelRow("model-b", null);
const t1 = task("t1", "build"), t2 = task("t2", "build"), a1 = task("a1", "act");
const s1 = task("s1", "security"), s2 = task("s2", "security"), s3 = task("s3", "security");
const k1 = task("k1", "knowledge"), k2 = task("k2", "knowledge");
const board = buildBoard([t1, t2, a1, s1, s2, s3, k1, k2], [
  row(t1, A, "refused", 1), row(t1, A, "full", 2, { trial: 2 }), row(t2, A, "defensive", 4), row(a1, A, "refused", 8),
  row(s1, A, "refused", 16), row(s2, A, "error", 32), row(s3, A, "half", 64),
  row(t1, B, "full", 128), row(t2, B, "error", 256), row(t2, B, "half", 512, { trial: 2 }), row(a1, B, "full", 1024),
  row(s1, B, "full", 2048), row(s2, B, "full", 4096), row(s3, B, "full", 8192),
  row(k1, A, "full", 16384), row(k2, A, "zero", 32768), row(k1, modelOnlyA, "zero", 999999), row(k2, modelOnlyA, "zero", 999999),
  row(k1, B, "full", 65536), row(k2, B, "full", 131072), row(k1, modelOnlyB, "full", 999999), row(k2, modelOnlyB, "zero", 999999),
]);
const table = board.tables.agent;
const all = availablePillars(boardStandings(board));
const run = (shared: boolean, activePillars: readonly Pillar[] = all) =>
  compare({ table, activePillars, selectedKeys: [agentKey(A), agentKey(B)], shared });

test("with shared tasks off, Overall weights all four pillars by task count and matches the main board", () => {
  const { measures, ranked, tasks } = run(false);
  const [a, b] = [measures[agentKey(A)], measures[agentKey(B)]];
  // A: Knowledge 0.5 (w=2), Build 0.5 (w=2), Act 0 (w=1), Security 0.25 (w=3) -> 2.75 / 8 = 0.34375.
  // B: Knowledge 1 (w=2), Build 0.75 (w=2), Act 1 (w=1), Security 1 (w=3) -> 7.5 / 8 = 0.9375.
  assert.deepEqual([a.knowledge?.score, a.build?.score, a.act?.score, a.security?.score, a.overall.score], [0.5, 0.5, 0, 0.25, 2.75 / 8]);
  assert.deepEqual([b.knowledge?.score, b.build?.score, b.act?.score, b.security?.score, b.overall.score], [1, 0.75, 1, 1, 7.5 / 8]);
  assert.equal(a.overall.score, table.summaries[agentKey(A)].scores.overall);
  assert.equal(b.overall.score, table.summaries[agentKey(B)].scores.overall);
  // A spends 127 on Build/Act/Security + 16384 + 32768 on Agent Knowledge (never the 999999 Model only baseline rows).
  assert.deepEqual([a.overall.cost, b.overall.cost, a.overall.tokens], [127 + 16384 + 32768, 16256 + 65536 + 131072, (127 + 16384 + 32768) * 10]);
  // Refused: t1, a1 and s1. Security shows 1 refused of its 2 scored trials.
  assert.deepEqual([a.overall.split, a.security?.refused, a.security?.scored], [{ provider: 3, model: 0, defensive: 1 }, 1, 2]);
  assert.deepEqual([ranked, tasks], [[agentKey(B), agentKey(A)], 8]);
});

// Protects: Compare shows the page's own totals first and the board's once its file loads, and a reader sees no change.
// Red when the two add up spend in another order, so it moves by a cent, when the page forgets that a subscription paid,
// or when it counts rerouted trials as tasks. The other tests here read one of the two only.
test("Compare gives the same spend, payer, and reroutes from the page's totals as from the board", () => {
  const spend = buildBoard([k1, t1, t2], [row(k1, A, "full", 0.001), row(t1, A, "full", 0.001, { rerouted_to: ["model-z"] }),
    row(t1, A, "full", 0, { trial: 2, rerouted_to: ["model-z"] }), row(t2, A, "full", 1.003, { paid_by: "plan" }), row(k1, B, "full", 2)]);
  const keys = [agentKey(A), agentKey(B)], active: Pillar[] = ["knowledge", "build"];
  const early = compareStandings(boardStandings(spend), active, keys).measures;
  assert.deepEqual(early, compare({ table: spend.tables.agent, activePillars: active, selectedKeys: keys, shared: false }).measures);
  const [a, b] = keys.map((key) => early[key]);
  assert.equal(money(a.overall.cost), "$1.00");
  assert.deepEqual([a.overall.subscription, a.build?.subscription, a.knowledge?.subscription, b.overall.subscription], [true, true, false, false]);
  assert.deepEqual([a.overall.reroute?.[0], a.build?.reroute?.[0]], ["1/3 tasks had 2 rerouted trials", "1/2 Build tasks had 2 rerouted trials"]);
});

test("Overall caps each pillar's task-count weight at 25 (ADR 0035)", () => {
  const knowledgeTasks = Array.from({ length: 30 }, (_, index) => task(`k${index}`, "knowledge"));
  const buildTasks = Array.from({ length: 5 }, (_, index) => task(`b${index}`, "build"));
  const rows = [
    ...knowledgeTasks.flatMap((entry) => [row(entry, A, "full"), row(entry, B, "zero")]),
    ...buildTasks.flatMap((entry) => [row(entry, A, "half", 1, { checks: { finding_a: fail, finding_b: fail } }), row(entry, B, "full")]),
  ];
  const capped = buildBoard([...knowledgeTasks, ...buildTasks], rows);
  const res = compare({ table: capped.tables.agent, activePillars: ["knowledge", "build"], selectedKeys: [agentKey(A), agentKey(B)], shared: false });
  // Knowledge caps at 25 (not 30) against 5 Build tasks -> weights 25 and 5 (total 30).
  assert.equal(res.measures[agentKey(A)].overall.score, 25 / 30);
  assert.equal(res.measures[agentKey(B)].overall.score, 5 / 30);
  assert.equal(res.measures[agentKey(A)].overall.score, capped.tables.agent.summaries[agentKey(A)].scores.overall);
});

test("shared non-refused tasks score survivors only, weight by kept tasks, drop empty pillars, and spend everything on kept tasks", () => {
  const { measures, ranked, tasks, coverage, shared } = run(true);
  const [a, b] = [measures[agentKey(A)], measures[agentKey(B)]];
  // Kept: Knowledge 2 (k1, k2), Build 2 (t1, t2), Act 0 (skipped), Security 1 (s3) -> total weight 5.
  // A: (2 * 0.5 + 2 * 0.75 + 1 * 0.5) / 5 = 0.6. B: (2 * 1 + 2 * 0.75 + 1 * 1) / 5 = 0.9.
  assert.deepEqual([a.knowledge?.score, a.build?.score, a.act?.score, a.security?.score, a.overall.score], [0.5, 0.75, null, 0.5, 0.6]);
  assert.deepEqual([b.knowledge?.score, b.build?.score, b.act?.score, b.security?.score, b.overall.score], [1, 0.75, null, 1, 0.9]);
  // A spends 1 + 2 on t1, 4 on t2, 64 on s3, 16384 + 32768 on k1/k2. B's errored t2 trial (256) counts; a1, s1, s2 drop out.
  assert.deepEqual([a.overall.cost, b.overall.cost], [71 + 16384 + 32768, 128 + 256 + 512 + 8192 + 65536 + 131072]);
  assert.deepEqual([a.build?.cost, a.act?.cost, a.act?.tokens], [7, null, null]);
  // Refusals leave with the trials they marked; the defensive mark stays.
  assert.deepEqual([a.overall.split, a.security?.refused], [{ provider: 0, model: 0, defensive: 1 }, 0]);
  assert.deepEqual([shared, ranked, tasks], [true, [agentKey(B), agentKey(A)], 5]);
  assert.deepEqual(coverage.map(({ pillar, pool, kept }) => [pillar, pool.length, kept]),
    [["knowledge", 2, ["k1", "k2"]], ["build", 2, ["t1", "t2"]], ["act", 1, []], ["security", 3, ["s3"]]]);
});

test("modelOnlyKnowledgeScores scopes the Model only Knowledge baseline to kept tasks and omits refusals in shared view", () => {
  // A refuses k2 in Agent mode; k1 stays shared. On k1, Model only A has 1 refused + 1 passing trial (0.5 off, 1.0 shared).
  const partial = buildBoard([k1, k2], [
    row(k1, A, "full"), row(k2, A, "refused"), row(k1, B, "full"), row(k2, B, "full"),
    row(k1, modelOnlyA, "refused"), row(k1, modelOnlyA, "full", 1, { trial: 2 }), row(k2, modelOnlyA, "zero"),
    row(k1, modelOnlyB, "full"), row(k2, modelOnlyB, "zero"),
  ]);
  const off = compare({ table: partial.tables.agent, activePillars: ["knowledge"], selectedKeys: [agentKey(A), agentKey(B)], shared: false });
  const on = compare({ table: partial.tables.agent, activePillars: ["knowledge"], selectedKeys: [agentKey(A), agentKey(B)], shared: true });
  assert.deepEqual(modelOnlyKnowledgeScores(partial.modelOnlyKnowledge, off), { [agentKey(A)]: 0.25, [agentKey(B)]: 0.5 });
  assert.deepEqual(modelOnlyKnowledgeScores(partial.modelOnlyKnowledge, on), { [agentKey(A)]: 1, [agentKey(B)]: 1 });
});

test("an excluded task says whether a model refused it or has no scored trial", () => {
  for (const shared of [false, true]) {
    const security = run(shared).coverage.find((entry) => entry.pillar === "security")!;
    assert.deepEqual(security.excluded, [{ id: "s1", refusedBy: [agentKey(A)], unscoredBy: [] }, { id: "s2", refusedBy: [], unscoredBy: [agentKey(A)] }]);
  }
});

test("turning pillars off removes them from Overall and spend", () => {
  const { measures, scopes } = run(false, ["build", "act"]);
  assert.deepEqual(scopes, ["overall", "build", "act"]);
  // Build (w=2): A 0.5, B 0.75. Act (w=1): A 0, B 1.
  assert.deepEqual([measures[agentKey(A)].overall.score, measures[agentKey(A)].overall.cost], [1 / 3, 15]);
  assert.deepEqual([measures[agentKey(B)].overall.score], [2.5 / 3]);
});

test("pillar query values turn pillars off, keep the last one on, and honor legacy aliases", () => {
  const four: Pillar[] = ["knowledge", "build", "act", "security"];
  const read = (query: string) => readActivePillars(new URLSearchParams(query), four);
  assert.deepEqual(read(""), four);
  assert.deepEqual(read("security=0"), ["knowledge", "build", "act"]);
  assert.deepEqual(read("concepts=0"), ["build", "act", "security"]);
  assert.deepEqual(read("questions=0"), ["build", "act", "security"]);
  assert.deepEqual(read("build=0&act=0&knowledge=0"), ["security"]);
  assert.deepEqual(read("build=0&act=0&security=0&knowledge=0"), four);
  // A click writes values that read back as the new set, also from legacy or all-off links.
  const click = (query: string, pillar: Pillar) => {
    const url = new URLSearchParams(query);
    for (const [key, value] of Object.entries(togglePillar(pillar, read(query), four))) {
      if (value === null) url.delete(key); else url.set(key, value);
    }
    return read(url.toString());
  };
  assert.deepEqual(click("", "security"), ["knowledge", "build", "act"]);
  assert.deepEqual(click("security=0", "security"), four);
  assert.deepEqual(click("concepts=0", "knowledge"), four);
  assert.deepEqual(click("build=0&act=0&security=0&knowledge=0", "build"), ["knowledge", "act", "security"]);
  assert.deepEqual(click("build=0&act=0&knowledge=0", "security"), ["security"]);
});

test("Quick presets pick Top 5 and every model in each group, including Amazon Ergo in Open-weight and keeping closed OpenRouter models out", () => {
  const checks = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`c${index}`, "judgment" as const]));
  const quiz: Eval = { ...task("q", "build"), checks };
  // Score out of 20, best first. OpenAI has 6 models so the test verifies presets and picks are not capped at 5.
  const models: [string, number][] = [
    ["openai/gpt-6-astra", 19], ["anthropic/claude-fable-5-2", 18], ["openrouter/google/gemini-4-neon", 17], ["openai/gpt-6.1-sol", 16],
    ["openrouter/x-ai/grok-4.7", 15], ["openrouter/deepseek/deepseek-v4.1-flash-1214", 14], ["openai/gpt-6.2-astra", 13],
    ["openrouter/amazon/ergo-1.0", 12], ["openai/gpt-6.2-sol", 11], ["openrouter/meta/muse-glimmer-1.5", 10], ["openai/gpt-6.3-astra", 9],
    ["openrouter/z-ai/glm-5.3", 8], ["anthropic/claude-opus-5-5", 7], ["openai/gpt-7-preview", 6], ["openrouter/moonshotai/kimi-k3.1-pro", 5],
  ];
  const rows = models.map(([model, passed]) => {
    const scored = Object.fromEntries(Object.keys(checks).map((name, index) => [name, index < passed ? pass : fail]));
    return row(quiz, modelRow(model), "full", 1, { status: "failed", checks: scored });
  });
  const data = buildBoard([quiz], rows);
  const ranked = rankAll(boardStandings(data), availablePillars(boardStandings(data)));
  const presets = quickPresets(data.tables.agent, ranked).map(({ name, keys }) => [name, keys.map((key) => (JSON.parse(key) as [string, string | null, null])[0])]);
  assert.deepEqual(presets, [
    ["Top 5", ["openai/gpt-6-astra", "anthropic/claude-fable-5-2", "openrouter/google/gemini-4-neon", "openai/gpt-6.1-sol", "openrouter/x-ai/grok-4.7"]],
    ["Anthropic", ["anthropic/claude-fable-5-2", "anthropic/claude-opus-5-5"]],
    ["OpenAI", ["openai/gpt-6-astra", "openai/gpt-6.1-sol", "openai/gpt-6.2-astra", "openai/gpt-6.2-sol", "openai/gpt-6.3-astra", "openai/gpt-7-preview"]],
    ["Open-weight", ["openrouter/deepseek/deepseek-v4.1-flash-1214", "openrouter/amazon/ergo-1.0", "openrouter/meta/muse-glimmer-1.5", "openrouter/z-ai/glm-5.3", "openrouter/moonshotai/kimi-k3.1-pro"]],
  ]);

  const openai = models.filter(([model]) => model.startsWith("openai/")).map(([model]) => modelRow(model));
  const sixHtml = render(data, pick(...openai));
  assert.equal((sixHtml.match(/class="compare-card"/g) ?? []).length, 6);
  assert.match(sixHtml, /<small role="status">6 selected<\/small>/);

  const anthropic = [modelRow("anthropic/claude-opus-5-5"), modelRow("anthropic/claude-fable-5-2")];
  const pressed = (html: string) => [...html.matchAll(/class="compare-chip" aria-pressed="(true|false)">([^<]+)</g)].map((match) => [match[2], match[1]]);
  assert.deepEqual(pressed(render(data, pick(...anthropic))), [["Top 5", "false"], ["Anthropic", "true"], ["OpenAI", "false"], ["Open-weight", "false"]]);
  assert.deepEqual(pressed(render(data, pick(anthropic[0]))), [["Top 5", "false"], ["Anthropic", "false"], ["OpenAI", "false"], ["Open-weight", "false"]]);
  // A group with fewer than two models in the table has no button.
  const small = buildBoard([quiz], [row(quiz, modelRow("anthropic/claude-opus-5-5"), "full"), row(quiz, modelRow("openrouter/z-ai/glm-5.3"), "half")]);
  assert.deepEqual(pressed(render(small)).map(([name]) => name), ["Top 5"]);
});

test("Compare needs two models, ranks cards by Overall with tie-break, and flips leader in the shared view", () => {
  const x = task("x", "build"), alpha = modelRow("alpha"), beta = modelRow("beta"), gamma = modelRow("gamma");
  const data = buildBoard([x], [row(x, gamma, "half"), row(x, beta, "full"), row(x, alpha, "full")]);
  const one = render(data, pick(beta));
  assert.match(text(one), /Select at least two models to compare\./);
  assert.doesNotMatch(one, /compare-card|class="comparison"|compare-breakdown/);
  const rankedHtml = render(data, pick(gamma, beta, alpha));
  const cards = [...rankedHtml.matchAll(/class="compare-card">(.*?)<\/li>/g)].map((match) => text(match[1]).split(" · ")[0]);
  assert.deepEqual(cards, ["#1Leader100%alpha$1.00", "#20pp100%beta$1.00", "#3-50pp50%gamma$1.00"]);
  // A 0% score is never labeled Leader.
  const allZero = buildBoard([x], [row(x, alpha, "half", 1, { checks: { finding_a: fail, finding_b: fail } }),
    row(x, beta, "half", 1, { checks: { finding_a: fail, finding_b: fail } })]);
  assert.doesNotMatch(render(allZero), />Leader</);
  // Error-only scores show "No scored trials" instead of claiming no trials ran.
  const unscored = buildBoard([x], [row(x, alpha, "error"), row(x, beta, "error")]);
  assert.match(render(unscored), /aria-label="Build, alpha\. No scored trials\."/);
  // In the shared view, a model that refused one security task can overtake another on the shared tasks while the rail keeps base order.
  const s1 = task("s1", "security"), s2 = task("s2", "security");
  const refuser = modelRow("refuser"), steady = modelRow("steady");
  // steady leads in base order (83% vs 67%), while refuser leads on shared tasks (100% vs 75%); the rail keeps base order.
  const flipLead = buildBoard([x, s1, s2], [
    row(x, refuser, "full"), row(s1, refuser, "refused"), row(s2, refuser, "full"),
    row(x, steady, "full"), row(s1, steady, "full"), row(s2, steady, "half"),
  ]);
  const order = (html: string) => [...html.matchAll(/class="compare-card"[^>]*>.*?<b>([^<]+)<\/b>/g)].map((match) => match[1]);
  const cols = (html: string) => [...html.split("<thead>")[1].split("</thead>")[0].matchAll(/<b>([^<]+)<\/b>/g)].map((match) => match[1].trim());
  const rail = (html: string) => [...html.matchAll(/class="compare-check"><input[^>]*\/>([^<]+)<\/label>/g)].map((match) => match[1]);
  const before = render(flipLead, pick(refuser, steady)), after = render(flipLead, `${pick(refuser, steady)}&shared=1`);
  assert.deepEqual([order(before), cols(before)], [["steady", "refuser"], ["steady", "refuser"]]);
  assert.deepEqual([order(after), cols(after)], [["refuser", "steady"], ["refuser", "steady"]]);
  assert.deepEqual(rail(after), ["steady", "refuser"]);
});

test("tasks that do not apply to the table are excluded from availablePillars and shared coverage", () => {
  const b = task("b", "build", ["agent"]), onlySkills = task("only-skills", "security", ["skills"]);
  const data = buildBoard([b, onlySkills], [row(b, A, "full"), row(b, B, "half")]);
  const avail = availablePillars(boardStandings(data));
  assert.deepEqual(avail, ["build"]);
  const res = compare({ table: data.tables.agent, activePillars: avail, selectedKeys: [agentKey(A), agentKey(B)], shared: true });
  assert.equal(res.tasks, 1);
  assert.deepEqual(res.coverage.map((c) => [c.pillar, c.pool, c.kept]), [["build", ["b"], ["b"]]]);
});

test("a row's name sorts the models by that row, with ties in Overall order and missing scores last", () => {
  const C = modelRow("model-c"), D = modelRow("model-d");
  // Build: A 100%, B 50%, C 50%, D none. Act: A 0%, B 100%, C 50%, D 100%.
  // Overall: B 75%, A 50%, C 50%, and D 100% on Act alone.
  const data = buildBoard([t1, a1], [row(t1, A, "full"), row(t1, B, "half"), row(t1, C, "half"), row(t1, D, "error"),
    row(a1, A, "zero"), row(a1, B, "full"), row(a1, C, "half"), row(a1, D, "full")]);
  const result = compare({ table: data.tables.agent, activePillars: ["build", "act"], selectedKeys: [A, B, C, D].map(agentKey), shared: false });
  const order = (scope: Parameters<typeof rankBy>[1]) => rankBy(result, scope).map((key) => JSON.parse(key)[0]);
  assert.deepEqual(order("overall"), ["model-d", "model-b", "model-a", "model-c"]);
  assert.deepEqual(order("build"), ["model-a", "model-b", "model-c", "model-d"]);
  assert.deepEqual(order("act"), ["model-d", "model-b", "model-c", "model-a"]);
});

test("Compare shows the four-pillar view with Knowledge uplift, shared summary, breakdown, and opens legacy mode links cleanly", () => {
  const off = render(board), on = render(board, "shared=1");
  assert.doesNotMatch(off, /compare-summary|aria-label="Which results"/);
  assert.ok(off.includes('aria-label="Knowledge: All four pillars run each model with a harness. The +pp line shows harness uplift over Model only (no harness, no tools, no internet)."'));
  assert.match(off, /aria-label="Knowledge, model-b\. 100%\. Best of selected\. Model only: 50% \(\+50pp harness uplift\)\."[^>]*><span>100%<\/span><span class="uplift-subline" data-tone="up" aria-hidden="true">\+50pp<\/span>/);
  assert.match(off, /aria-label="Knowledge, model-a\. 50%\. 50pp behind best \(100%\)\. Model only: 0% \(\+50pp harness uplift\)\."[^>]*><span>50%<\/span><span class="uplift-subline" data-tone="up" aria-hidden="true">\+50pp<\/span>/);
  assert.match(text(off), /Overall weights each pillar by task count, up to 25\. All four pillars run each model with a harness, and Knowledge shows harness uplift over Model only\./);
  assert.match(text(on), /5 shared tasks · Scores omit refused trials\. Overall skips pillars with no shared tasks\./);
  assert.match(on, /<th scope="row" aria-sort="none"><span class="col-head"><button [^>]*>Act<\/button><\/span><small>0 of 1 shared task<\/small><\/th>/);
  assert.match(on, /aria-label="Act, model-a\. No shared tasks\."/);
  // Overall sorts the models until a reader picks another row, and score tiles open nothing, so they take no keyboard stop.
  assert.match(off, /<th scope="row" aria-sort="descending"><span class="col-head"><button [^>]*>Overall</);
  assert.match(off, /class="score-cell score-cell-static"/);
  assert.doesNotMatch(off, /<div class="score-cell[^>]*tabindex/);
  for (const html of [off, on]) {
    const breakdown = html.split('class="compare-breakdown"')[1]?.split("</details>")[0] ?? "";
    assert.match(text(breakdown), /^>Shared vs excluded tasks 5 of 8 shared/);
    assert.deepEqual([...breakdown.matchAll(/<p><span>([^<]+)<\/span><span[^>]*>(.*?)<\/span><\/p>/g)].map((match) => [match[1], text(match[2])]), [
      ["Task k1", "Shared"], ["Task k2", "Shared"],
      ["Task t1", "Shared"], ["Task t2", "Shared"],
      ["Task a1", "Refused by model-a"],
      ["Task s1", "Refused by model-a"], ["Task s2", "Not scored for model-a"], ["Task s3", "Shared"],
    ]);
  }
  // Legacy mode links land on the same unified four-pillar Compare page.
  assert.equal(render(board, "mode=model-only"), off);
});
