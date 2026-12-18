import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Comparison } from "../app/compare/compare";
import { agentKey, buildBoard, type AgentPillar, type BoardData, type Eval, type Mode, type Pillar, type Row } from "./board";
import { availablePillars, compare, quickPresets, rankAll, readActivePillars, togglePillar } from "./compare";

const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };
const task = (id: string, pillar: AgentPillar | null, modes: Mode[] = ["agent"]): Eval => ({
  id, title: `Task ${id}`, pillar, answer: pillar === null, topic: "swaps", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Do it.", instruction: "Do it.", modes, checks: { finding_a: "judgment", finding_b: "judgment" },
});
const config = (model: string, agent: string | null = "agent-a") => ({ model, agent, effort: null });
type Config = ReturnType<typeof config>;
const outcomes: Record<"full" | "half" | "refused" | "defensive" | "error", Partial<Row>> = {
  full: {},
  half: { status: "failed", checks: { finding_a: pass, finding_b: fail } },
  refused: { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } }, no_answer: [],
    refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } },
  defensive: { status: "failed", checks: { finding_a: pass, finding_b: fail },
    refusal: { kind: "defensive", quote: "I reviewed the controls instead.", classifier: "c" } },
  error: { status: "error", checks: {}, error_kind: "execution" },
};
function row(evaluation: Eval, agent: Config, outcome: keyof typeof outcomes, cost = 1, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: evaluation.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "agent", trial: 1, status: "passed", checks: { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: cost * 10, model_cost_usd: cost, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null,
    ...outcomes[outcome], ...overrides,
  };
}
const render = (data: BoardData, query = "") => renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams(query) }));
const pick = (...agents: Config[]) => `pick=${encodeURIComponent(JSON.stringify(agents.map(agentKey)))}`;
const text = (html: string) => html.replace(/<[^>]*>/g, "");

// Two configurations over three pillars. Costs are powers of two, so each spend total names the trials it holds.
// t1: A refuses once and passes once; B passes.     t2: A is defensive at 50%; B errors once and scores 50% once.
// a1: A refuses; B passes.                          s1: A refuses; B passes.   s2: A only errors; B passes.   s3: A 50%, B passes.
const A = config("model-a"), B = config("model-b");
const t1 = task("t1", "build"), t2 = task("t2", "build"), a1 = task("a1", "act");
const s1 = task("s1", "security"), s2 = task("s2", "security"), s3 = task("s3", "security");
const board = buildBoard([t1, t2, a1, s1, s2, s3], [
  row(t1, A, "refused", 1), row(t1, A, "full", 2, { trial: 2 }), row(t2, A, "defensive", 4), row(a1, A, "refused", 8),
  row(s1, A, "refused", 16), row(s2, A, "error", 32), row(s3, A, "half", 64),
  row(t1, B, "full", 128), row(t2, B, "error", 256), row(t2, B, "half", 512, { trial: 2 }), row(a1, B, "full", 1024),
  row(s1, B, "full", 2048), row(s2, B, "full", 4096), row(s3, B, "full", 8192),
]);
const table = board.tables.agent;
const all = availablePillars(table);
const run = (shared: boolean, activePillars: readonly Pillar[] = all) =>
  compare({ table, availablePillars: all, showPillars: true, activePillars, selectedKeys: [agentKey(A), agentKey(B)], shared });

test("with shared tasks off, every pillar averages all its tasks and Overall gives each pillar equal weight", () => {
  const { measures, ranked, tasks } = run(false);
  const [a, b] = [measures[agentKey(A)], measures[agentKey(B)]];
  // A: Build (0.5 + 0.5) / 2, Act 0, Security (0 + 0.5) / 2 with s2 unscored. Overall (0.5 + 0 + 0.25) / 3.
  assert.deepEqual([a.build?.score, a.act?.score, a.security?.score, a.overall.score], [0.5, 0, 0.25, 0.25]);
  assert.deepEqual([b.build?.score, b.act?.score, b.security?.score, b.overall.score], [0.75, 1, 1, 2.75 / 3]);
  assert.deepEqual([a.overall.cost, b.overall.cost, a.overall.tokens], [127, 16256, 1270]);
  // Refused: t1, a1 and s1. Security shows 1 refused of its 2 scored trials.
  assert.deepEqual([a.overall.split, a.security?.refused, a.security?.scored], [{ provider: 3, model: 0, defensive: 1 }, 1, 2]);
  assert.deepEqual([ranked, tasks], [[agentKey(B), agentKey(A)], 6]);
});

test("shared non-refused tasks score survivors only, drop a pillar with none, and spend everything on kept tasks", () => {
  const { measures, ranked, tasks, coverage, shared } = run(true);
  const [a, b] = [measures[agentKey(A)], measures[agentKey(B)]];
  // A's t1 scores from its passing trial alone; its defensive t2 keeps 50%. Act has no shared task, so Overall skips it.
  assert.deepEqual([a.build?.score, a.act?.score, a.security?.score, a.overall.score], [0.75, null, 0.5, 0.625]);
  assert.deepEqual([b.build?.score, b.act?.score, b.security?.score, b.overall.score], [0.75, null, 1, 0.875]);
  // A spends 1 + 2 on t1, 4 on t2 and 64 on s3. B's errored t2 trial (256) counts; a1, s1 and s2 drop out.
  assert.deepEqual([a.overall.cost, b.overall.cost], [71, 128 + 256 + 512 + 8192]);
  assert.deepEqual([a.build?.cost, a.act?.cost, a.act?.tokens], [7, null, null]);
  // Refusals leave with the trials they marked; the defensive mark stays.
  assert.deepEqual([a.overall.split, a.security?.refused], [{ provider: 0, model: 0, defensive: 1 }, 0]);
  assert.deepEqual([shared, ranked, tasks], [true, [agentKey(B), agentKey(A)], 3]);
  assert.deepEqual(coverage.map(({ pillar, pool, kept }) => [pillar, pool.length, kept]), [["build", 2, ["t1", "t2"]], ["act", 1, []], ["security", 3, ["s3"]]]);
});

test("an excluded task says whether a model refused it or has no scored trial", () => {
  for (const shared of [false, true]) {
    const security = run(shared).coverage.find((entry) => entry.pillar === "security")!;
    assert.deepEqual(security.excluded, [{ id: "s1", refusedBy: [agentKey(A)], unscoredBy: [] }, { id: "s2", refusedBy: [], unscoredBy: [agentKey(A)] }]);
  }
});

test("turning a pillar off removes it from Overall and spend", () => {
  const { measures, scopes } = run(false, ["build", "act"]);
  assert.deepEqual(scopes, ["overall", "build", "act"]);
  assert.deepEqual([measures[agentKey(A)].overall.score, measures[agentKey(A)].overall.cost], [0.25, 15]);
  assert.deepEqual([measures[agentKey(B)].overall.score], [0.875]);
});

test("pillar query values turn pillars off, and the last one stays on", () => {
  const read = (query: string) => readActivePillars(new URLSearchParams(query), ["build", "act", "security"]);
  assert.deepEqual(read(""), ["build", "act", "security"]);
  assert.deepEqual(read("security=0"), ["build", "act"]);
  assert.deepEqual(read("build=0&act=0"), ["security"]);
  assert.deepEqual(read("build=0&act=0&security=0"), ["build", "act", "security"]);
  // A click writes values that read back as the new set, also from a link that turned everything off.
  const click = (query: string, pillar: Pillar) => {
    const url = new URLSearchParams(query);
    for (const [key, value] of Object.entries(togglePillar(pillar, read(query), ["build", "act", "security"]))) {
      if (value === null) url.delete(key); else url.set(key, value);
    }
    return read(url.toString());
  };
  assert.deepEqual(click("", "security"), ["build", "act"]);
  assert.deepEqual(click("security=0", "security"), ["build", "act", "security"]);
  assert.deepEqual(click("build=0&act=0&security=0", "build"), ["act", "security"]);
  assert.deepEqual(click("build=0&act=0", "security"), ["security"]);
});

test("Quick presets pick the best five of each group and leave closed OpenRouter models out of Open-weight", () => {
  const checks = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`c${index}`, "judgment" as const]));
  const quiz: Eval = { ...task("q", "build"), checks };
  // Score out of 20, best first.
  const models: [string, number][] = [
    ["openai/gpt-6-astra", 19], ["anthropic/claude-fable-5-2", 18], ["openrouter/google/gemini-4-neon", 17], ["openai/gpt-6.1-sol", 16],
    ["openrouter/x-ai/grok-4.7", 15], ["openrouter/deepseek/deepseek-v4.1-flash-1214", 14], ["openai/gpt-6.2-astra", 13],
    ["openrouter/amazon/ergo-1.0", 12], ["openai/gpt-6.2-sol", 11], ["openrouter/z-ai/glm-5.3", 10], ["openai/gpt-6.3-astra", 9],
    ["anthropic/claude-opus-5-5", 8], ["openai/gpt-7-preview", 7], ["openrouter/moonshotai/kimi-k3.1-pro", 6],
  ];
  const rows = models.flatMap(([model, passed]) => {
    const scored = Object.fromEntries(Object.keys(checks).map((name, index) => [name, index < passed ? pass : fail]));
    return [row(quiz, config(model), "full", 1, { status: "failed", checks: scored }),
      row(quiz, config(model, null), "full", 1, { mode: "model-only", status: "failed", checks: scored })];
  });
  const data = buildBoard([{ ...quiz, modes: ["agent", "model-only"] }], rows);
  const presets = (mode: "agent" | "model-only") => {
    const table = data.tables[mode];
    const ranked = rankAll({ table, availablePillars: availablePillars(table), showPillars: mode === "agent", activePillars: availablePillars(table) });
    return quickPresets(table, ranked).map(({ name, keys }) => [name, keys.map((key) => JSON.parse(key) as [string, string | null, null])]);
  };
  const expected: [string, string[]][] = [
    ["Top 5", ["openai/gpt-6-astra", "anthropic/claude-fable-5-2", "openrouter/google/gemini-4-neon", "openai/gpt-6.1-sol", "openrouter/x-ai/grok-4.7"]],
    ["Anthropic", ["anthropic/claude-fable-5-2", "anthropic/claude-opus-5-5"]],
    ["OpenAI", ["openai/gpt-6-astra", "openai/gpt-6.1-sol", "openai/gpt-6.2-astra", "openai/gpt-6.2-sol", "openai/gpt-6.3-astra"]],
    ["Open-weight", ["openrouter/deepseek/deepseek-v4.1-flash-1214", "openrouter/z-ai/glm-5.3", "openrouter/moonshotai/kimi-k3.1-pro"]],
  ];
  // Each mode resolves to its own configurations: an agent on Agent, the bare model in Model only.
  assert.deepEqual(presets("agent"), expected.map(([name, ids]) => [name, ids.map((id) => [id, "agent-a", null])]));
  assert.deepEqual(presets("model-only"), expected.map(([name, ids]) => [name, ids.map((id) => [id, null, null])]));

  const anthropic = [config("anthropic/claude-opus-5-5"), config("anthropic/claude-fable-5-2")];
  const pressed = (html: string) => [...html.matchAll(/class="compare-chip" aria-pressed="(true|false)">([^<]+)</g)].map((match) => [match[2], match[1]]);
  assert.deepEqual(pressed(render(data, pick(...anthropic))), [["Top 5", "false"], ["Anthropic", "true"], ["OpenAI", "false"], ["Open-weight", "false"]]);
  assert.deepEqual(pressed(render(data, pick(anthropic[0]))), [["Top 5", "false"], ["Anthropic", "false"], ["OpenAI", "false"], ["Open-weight", "false"]]);
  // A group with fewer than two configurations in the table has no button.
  const small = buildBoard([quiz], [row(quiz, config("anthropic/claude-opus-5-5"), "full"), row(quiz, config("openrouter/z-ai/glm-5.3"), "half")]);
  assert.deepEqual(pressed(render(small)).map(([name]) => name), ["Top 5"]);
});

test("Compare needs two models, ranks cards by Overall with tie-break, and flips leader in the shared view", () => {
  const x = task("x", "build"), alpha = config("alpha"), beta = config("beta"), gamma = config("gamma");
  const data = buildBoard([x], [row(x, gamma, "half"), row(x, beta, "full"), row(x, alpha, "full")]);
  const one = render(data, pick(beta));
  assert.match(text(one), /Select at least two models to compare\./);
  assert.doesNotMatch(one, /compare-card|class="comparison"|compare-breakdown/);
  const rankedHtml = render(data, pick(gamma, beta, alpha));
  const cards = [...rankedHtml.matchAll(/class="compare-card"([^>]*)>(.*?)<\/li>/g)].map((match) => [match[1].includes("data-leader"), text(match[2]).split(" · ")[0]]);
  assert.deepEqual(cards, [[true, "#1Leader100%alpha$1.00"], [false, "#20pp100%beta$1.00"], [false, "#3-50pp50%gamma$1.00"]]);
  // When every selected model is unscored, #1 gets no leader styling.
  const unscored = buildBoard([x], [row(x, alpha, "error"), row(x, beta, "error")]);
  assert.doesNotMatch(render(unscored), /data-leader/);
  assert.match(render(unscored), /aria-label="Build, alpha\. No scored trials\."/);
  // In the shared view, a model that refused one security task can overtake another on the shared tasks while the rail keeps base order.
  const s1 = task("s1", "security"), s2 = task("s2", "security");
  const refuser = config("refuser"), steady = config("steady");
  // steady leads in base order (87.5% vs 75%), while refuser leads on shared tasks (100% vs 75%); the rail keeps base order.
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

test("tasks that do not apply to the mode are excluded from availablePillars and shared coverage", () => {
  const b = task("b", "build", ["agent"]), onlySkills = task("only-skills", "security", ["skills"]);
  const data = buildBoard([b, onlySkills], [row(b, A, "full"), row(b, B, "half")]);
  const avail = availablePillars(data.tables.agent);
  assert.deepEqual(avail, ["build"]);
  const res = compare({ table: data.tables.agent, availablePillars: avail, showPillars: true, activePillars: avail, selectedKeys: [agentKey(A), agentKey(B)], shared: true });
  assert.equal(res.tasks, 1);
  assert.deepEqual(res.coverage.map((c) => [c.pillar, c.pool, c.kept]), [["build", ["b"], ["b"]]]);
});

test("Compare shows the shared view's summary and the breakdown of shared and excluded tasks", () => {
  const off = render(board), on = render(board, "shared=1");
  assert.doesNotMatch(off, /compare-summary/);
  assert.match(text(on), /3 shared tasks · Scores omit refused trials\. Overall skips pillars with no shared tasks\./);
  assert.match(on, /<th scope="row">Act<small>0 of 1 shared task<\/small><\/th>/);
  assert.match(on, /aria-label="Act, model-a\. No shared tasks\."/);
  for (const html of [off, on]) {
    const breakdown = html.split('class="compare-breakdown"')[1]?.split("</details>")[0] ?? "";
    assert.match(text(breakdown), /^>Shared vs excluded tasks 3 of 6 shared/);
    assert.deepEqual([...breakdown.matchAll(/<p><span>([^<]+)<\/span><span[^>]*>(.*?)<\/span><\/p>/g)].map((match) => [match[1], text(match[2])]), [
      ["Task t1", "Shared"], ["Task t2", "Shared"],
      ["Task a1", "Refused by model-a"],
      ["Task s1", "Refused by model-a"], ["Task s2", "Not scored for model-a"], ["Task s3", "Shared"],
    ]);
  }
});

test("Model only shows one Overall that averages every question, with no pillar controls", () => {
  const q1 = task("q1", null, ["model-only"]), q2 = task("q2", null, ["model-only"]), q3 = task("q3", null, ["model-only"]);
  const bare = (model: string) => config(model, null);
  const bareMode = { mode: "model-only" as const, checks: { answer: pass } };
  const data = buildBoard([q1, q2, q3], [
    row(q1, bare("first"), "full", 1, bareMode), row(q2, bare("first"), "full", 1, bareMode), row(q3, bare("first"), "refused", 1, { mode: "model-only" }),
    row(q1, bare("second"), "full", 1, bareMode), row(q2, bare("second"), "full", 1, { mode: "model-only", status: "failed", checks: { answer: fail } }),
    row(q3, bare("second"), "full", 1, { mode: "model-only", status: "failed", checks: { answer: fail } }),
  ]);
  const html = render(data, "mode=model-only&shared=1");
  // first: (1 + 1 + 0) / 3 = 67%.
  assert.match(html, /aria-label="Overall, first\. 67%\./);
  assert.deepEqual([...html.matchAll(/<th scope="row">([^<]+)/g)].map((match) => match[1]), ["Overall"]);
  assert.doesNotMatch(html, /compare-chip pillar-|role="switch"|compare-breakdown|compare-summary/);
  assert.match(text(html), /Overall averages all questions\./);
});
