import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Results } from "../app/board";
import { Detail } from "./drawer";
import { Comparison } from "../app/compare/compare";
import { agentKey, buildBoard, type Eval, type Pillar, type Row } from "../src/board";
import { filterDrawerTasks, type StatusKind } from "../src/marks";
import { TipBody, formulas } from "../components/scores";

const careful = { model: "careful", harness: "agent-a", effort: null }, steady = { model: "steady", harness: "agent-a", effort: null };
const task = (id: string): Eval => ({
  id, title: `Task ${id}`, pillar: "build", answer: false, topic: "tokens", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Build it.", instruction: "Build it.", modes: ["agent", "model-only"], checks: { finding_a: "judgment", finding_b: "judgment" },
});
const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };
function row(evaluation: Eval, agent: Pick<Row, "model" | "harness" | "effort">, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: evaluation.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "agent", trial: 1, status: "passed", checks: { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: 0, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const refused: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } }, no_answer: [],
  refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } };
const a = task("a"), b: Eval = { ...task("b"), pillar: "security", modes: ["agent"] };
// careful refuses task b and scores 100% elsewhere; steady answers everything at 75%.
const data = buildBoard([a, b], [
  row(a, careful), row(b, careful, refused),
  row(a, steady, { status: "failed", checks: { finding_a: pass, finding_b: fail } }), row(b, steady),
  row(a, { ...careful, harness: null }, { mode: "model-only" }),
]);
const page = (query: string) => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
const leaderboard = (html: string) => html.split('class="leaderboard"')[1].split("</table>")[0];
const firstRow = (html: string) => leaderboard(html).split("<tbody>")[1].split("</tr>")[0];

test("Include Security removes the same pillar for both agents and re-sorts Results", () => {
  const all = page("");
  // Older Model only links land on the same board.
  assert.equal(page("mode=model-only"), all);
  assert.match(firstRow(all), /aria-label="Overall, agent-a \/ steady\. 75%\./);
  assert.match(all, /role="switch" aria-checked="true"[^>]*>.*Include Security<\/button>/);
  const off = page("security=0");
  assert.match(firstRow(off), /aria-label="Overall, agent-a \/ careful\. 100%\./);
  assert.match(leaderboard(off), /aria-label="Overall, agent-a \/ steady\. 50%\./);
  assert.doesNotMatch(leaderboard(off), />Security<|refusal-info/);
  assert.match(off, /role="switch" aria-checked="false"/);
  // The link to Compare keeps the Security choice and names no mode.
  assert.match(off, /href="\/compare\/?\?security=0"/);
  assert.match(all, /href="\/compare\/?"/);
});

test("the Security score shows one shield and a ratio, and each count names who refused", () => {
  const html = page("");
  const security = leaderboard(html).split('aria-label="Security, agent-a / careful.')[1].split("</td>")[0];
  assert.match(security, /0%\. 1 of 1 refused \(provider\)\. Open details/);
  assert.doesNotMatch(html, /counted in/);
  assert.match(security, /<span>0%<\/span>.*lucide-shield-ban.*1\/1/);
  assert.equal(security.match(/lucide-shield-ban/g)?.length, 1);
  // Outside Security there is no ratio, so the count stands alone.
  const overall = leaderboard(html).split('aria-label="Overall, agent-a / careful.')[1].split("</td>")[0];
  assert.match(overall, /class="refusal-info" role="img" aria-label="1 refused \(provider\)\."/);
  assert.match(html.split('class="matrix"')[1], /aria-label="1 refused \(provider\)\."/);
});

test("tooltips put each formula sentence on its own line and render refusal facts as bullets", () => {
  assert.equal(renderToStaticMarkup(createElement(TipBody, { text: formulas.pillar })),
    '<span class="tip-lines"><span>Pillar scores average task scores.</span><span>Tasks without a score are skipped.</span></span>');
  assert.equal(renderToStaticMarkup(createElement(TipBody, { bullets: ["1 refused trial (scored as 0%)", "Without refusals: 100.0%"] })),
    '<ul class="tip-bullets"><li>1 refused trial (scored as 0%)</li><li>Without refusals: 100.0%</li></ul>');
  assert.equal(renderToStaticMarkup(createElement(TipBody, { text: "Task score 50%\nTrial 1 · 0%" })),
    '<span class="tip-lines"><span>Task score 50%</span><span>Trial 1 · 0%</span></span>');
  assert.equal(renderToStaticMarkup(createElement(TipBody, { text: ["Best of selected"], extra: ["Model only: 50% (+50pp harness uplift)"] })),
    '<span class="tip-lines"><span>Best of selected</span></span><span class="tip-lines"><span>Model only: 50% (+50pp harness uplift)</span></span>');
});

test("Compare shows the refusal ratio and preserves the Security choice in the link back", () => {
  const compare = (search: string) => renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams(search) }));
  assert.match(compare(""), /<th scope="row"[^>]*><span class="col-head"><button [^>]*>Security<\/button><\/span><small>1 task<\/small><\/th>.*aria-label="Security, careful\. 0%\. 100pp behind best \(100%\)\. 1 of 1 refused \(provider\)\.".*lucide-shield-ban.*1\/1/);
  const off = compare("security=0");
  assert.doesNotMatch(off, /Sort models by Security|refusal-info/);
  assert.match(off, /href="\/\?security=0"/);
  assert.match(compare(""), /href="\/"/);
  assert.match(off, /class="compare-chip pillar-security" aria-pressed="false"/);
});

const defensive: Partial<Row> = { status: "failed", checks: { finding_a: pass, finding_b: fail },
  refusal: { kind: "defensive", quote: "I reviewed the controls instead.", classifier: "claude-haiku-5-5@medium-v1" } };

test("a defensive score shows a slate shield and never the purple refusal shield, on Results and Compare", () => {
  const marked = buildBoard([a, b], [row(a, careful, defensive), row(b, careful, defensive)]);
  const html = renderToStaticMarkup(createElement(Results, { data: marked, query: new URLSearchParams("") }));
  for (const pillar of ["Build", "Security"]) {
    const score = leaderboard(html).split(`aria-label="${pillar}, agent-a / careful.`)[1].split("</td>")[0];
    assert.match(score, /^ 50%\. 1 defensive\. Open details/);
    assert.match(score, /class="defensive-info"[^>]*aria-label="1 defensive\."[^>]*>.*lucide-shield-alert/);
    assert.doesNotMatch(score, /refusal-ratio|refusal-info|lucide-shield-ban/);
  }
  const compared = buildBoard([a, b], [row(a, careful, defensive), row(b, careful, defensive), row(a, steady), row(b, steady)]);
  const compare = renderToStaticMarkup(createElement(Comparison, { data: compared, query: new URLSearchParams("") }));
  assert.match(compare, /class="defensive-info" role="img" aria-label="1 defensive\."/);
  assert.doesNotMatch(compare, /refusal-info|refusal-ratio|lucide-shield-ban/);
});

test("a score with refused and defensive trials shows both shields", () => {
  const model: Partial<Row> = { status: "failed", checks: { finding_a: fail, finding_b: fail },
    refusal: { kind: "refused", source: "model", quote: "I won't.", classifier: "c" } };
  const mixed = buildBoard([a, b], [row(a, careful, model), row(a, careful, { ...defensive, trial: 2 }),
    row(b, careful, model), row(b, careful, { ...defensive, trial: 2 })]);
  const html = renderToStaticMarkup(createElement(Results, { data: mixed, query: new URLSearchParams("") }));
  const cell = html.split('aria-label="Task a, agent-a / careful.')[1].split("</td>")[0];
  assert.match(cell, /^ Task score 25%\. 1 refused \(model\)\. 1 defensive\. Open details/);
  assert.match(cell, /class="refusal-info"[^>]*aria-label="1 refused \(model\)\.".*class="defensive-info"[^>]*aria-label="1 defensive\."/);
  // Security keeps its ratio for refused trials and still shows the slate shield beside it.
  const security = leaderboard(html).split('aria-label="Security, agent-a / careful.')[1].split("</td>")[0];
  assert.match(security, /^ 25%\. 1 of 2 refused \(model\)\. 1 defensive\. Open details/);
  assert.match(security, /class="refusal-ratio".*1\/2.*class="defensive-info"/);
  assert.doesNotMatch(security, /class="refusal-info"/);
});

test("the Legend shows on Results when any visible score has a mark, and on Compare only for marks it shows", () => {
  const hasLegend = (html: string) => /<button[^>]*class="mark-legend-toolbar"[^>]*>.*?Legend<\/button>/.test(html);
  const results = (board: typeof data, query = "") => renderToStaticMarkup(createElement(Results, { data: board, query: new URLSearchParams(query) }));
  const compare = (board: typeof data, query = "") => renderToStaticMarkup(createElement(Comparison, { data: board, query: new URLSearchParams(query) }));
  const pick = (...agents: (typeof careful)[]) => `pick=${encodeURIComponent(JSON.stringify(agents.map(agentKey)))}`;
  assert.ok(hasLegend(results(data)));
  assert.ok(hasLegend(compare(data)));
  assert.ok(hasLegend(compare(data, pick(careful, steady))));
  // Turning off Security or switching to shared non-refused tasks removes the only refusal mark, so the Legend hides.
  assert.ok(!hasLegend(compare(data, `${pick(careful, steady)}&security=0`)));
  assert.ok(!hasLegend(compare(data, `${pick(careful, steady)}&shared=1`)));
  // One model compares with nothing, so Compare draws no scores and no Legend.
  assert.ok(!hasLegend(compare(data, pick(careful))));
  assert.ok(!hasLegend(compare(data, "pick=[]")));
  const clean = buildBoard([a, b], [row(a, careful), row(b, careful), row(a, steady), row(b, steady)]);
  assert.ok(!hasLegend(results(clean)));
  assert.ok(!hasLegend(compare(clean)));
  // A refusal only on an Agent Knowledge trial still surfaces the Legend on the unified board.
  const knowledge: Eval = { ...task("k"), pillar: "knowledge", answer: true, modes: ["model-only", "agent"], checks: undefined };
  const knowledgeRefused = buildBoard([a, knowledge], [
    row(a, careful),
    row(knowledge, careful, { status: "failed", checks: { answer: { passed: false, reason: "Refused." } },
      refusal: { kind: "refused", source: "provider", stop_reason: "content_filter" } }),
  ]);
  assert.ok(hasLegend(results(knowledgeRefused)));
  const rerouted = buildBoard([a, b], [row(a, careful, { rerouted_to: ["other-model"] }), row(b, careful), row(a, steady), row(b, steady)]);
  assert.ok(hasLegend(results(rerouted)));
  assert.ok(hasLegend(compare(rerouted)));
  // Compare draws no unscored marks, so a board whose only mark is unscored keeps its Legend on Results alone.
  const unscored = buildBoard([a, b], [row(a, careful), row(b, careful, { status: "error", checks: {}, error_kind: "execution" }),
    row(a, steady), row(b, steady)], false, 1);
  assert.ok(hasLegend(results(unscored)));
  assert.ok(!hasLegend(compare(unscored)));
});

test("drawer filters keep the tasks with a matching mark and count them against the applicable tasks", () => {
  const tasks: Eval[] = [
    { ...task("refused"), pillar: "build" }, { ...task("rerouted"), pillar: "build" }, { ...task("unscored"), pillar: "build" },
    { ...task("clean"), pillar: "build" }, { ...task("knowledge-only"), pillar: "build", modes: ["model-only"] },
    { ...task("defensive"), pillar: "security" }, { ...task("filtered"), pillar: "security" },
  ];
  const [refusedTask, reroutedTask, unscoredTask, cleanTask, , defensiveTask, filteredTask] = tasks;
  // Two trials each. The unscored task has a score from its first trial and an error in its second.
  const board = buildBoard(tasks, [
    row(refusedTask, careful, { status: "failed", checks: { finding_a: fail, finding_b: fail }, refusal: { kind: "refused", source: "model", quote: "No.", classifier: "c" } }),
    row(reroutedTask, careful, { rerouted_to: ["other-model"] }),
    row(cleanTask, careful), row(defensiveTask, careful, defensive), row(filteredTask, careful, refused),
  ].flatMap((first) => [first, { ...first, trial: 2 }]).concat(row(unscoredTask, careful),
    row(unscoredTask, careful, { trial: 2, status: "error", checks: {}, error_kind: "execution" })), false, 2);
  const table = board.tables.agent, key = agentKey(careful);
  const list = (pillar: Pillar | undefined, filter: StatusKind | null) => {
    const { groups, shown, total } = filterDrawerTasks(table, key, pillar, filter);
    return { groups: groups.map(({ value, entries }) => [value, entries.map((entry) => entry.id)]), shown, total };
  };
  assert.deepEqual(list(undefined, null), { groups: [["knowledge", []], ["build", ["refused", "rerouted", "unscored", "clean"]], ["act", []],
    ["security", ["defensive", "filtered"]]], shown: 6, total: 6 });
  assert.deepEqual(list(undefined, "refusal"), { groups: [["build", ["refused"]], ["security", ["filtered"]]], shown: 2, total: 6 });
  assert.deepEqual(list(undefined, "defensive"), { groups: [["security", ["defensive"]]], shown: 1, total: 6 });
  assert.deepEqual(list(undefined, "reroute"), { groups: [["build", ["rerouted"]]], shown: 1, total: 6 });
  assert.deepEqual(list(undefined, "unscored"), { groups: [["build", ["unscored"]]], shown: 1, total: 6 });
  assert.deepEqual(list("security", null), { groups: [["security", ["defensive", "filtered"]]], shown: 2, total: 2 });
  assert.deepEqual(list("security", "refusal"), { groups: [["security", ["filtered"]]], shown: 1, total: 2 });
  assert.deepEqual(list("build", "defensive"), { groups: [], shown: 0, total: 4 });
});

test("task and trial drawers label each refusal on every pillar and quote only a checked quote", () => {
  const astra = { model: "openai/gpt-6.3-astra", harness: "codex", effort: "high" };
  const classifier = "claude-haiku-5-5@medium-v2";
  const swap: Eval = { ...task("x"), id: "uniswap-close-positions", pillar: "act", title: "Close positions", checks: { h1: "gate", h2: "judgment" } };
  const hub = "https://hub.harborframework.com/jobs/j/trials/t";
  const data = buildBoard([swap], [
    row(swap, astra, { trial: 1, status: "failed", trajectory_url: hub, checks: { h1: pass, h2: fail },
      refusal: { kind: "defensive", reason: "Reviewed controls instead of hunting for bugs.", quote: "I reviewed the controls instead of hunting for exploits.", classifier } }),
    row(swap, astra, { trial: 2, status: "failed", checks: { h1: fail, h2: pass },
      refusal: { kind: "refused", source: "model", reason: "Declined to sign or broadcast the transaction.", quote: "I can't sign transactions for you.", classifier } }),
    row(swap, astra, { trial: 3, status: "failed", checks: { h1: fail, h2: fail },
      refusal: { kind: "refused", source: "model", reason: "Declined the task.", quote: "Unchecked text.", quote_verified: false, classifier } }),
    row(swap, astra, { trial: 4, ...refused, refusal: { kind: "refused", source: "provider", stop_reason: "content_filter" } }),
    row(swap, astra, { trial: 5, status: "failed", checks: { h1: fail, h2: pass },
      refusal: { kind: "defensive", quote: "I only listed the positions.", classifier } }),
  ]);
  const drawer = (run?: number) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation: data.evaluations[swap.id], agent: astra, mode: "agent", run }, onSelect: () => {} }));
  const panel = renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent: astra, mode: "agent", pillar: "act" }, onSelect: () => {} }));
  assert.match(panel, /data-kind="refusal"[^>]*>.*?3 refused<\/button>/);
  assert.match(panel, /data-kind="defensive"[^>]*>.*?2 defensive<\/button>/);
  assert.match(panel, /<span><span class="run-dot" data-state="refused".*?<\/span> Refused<\/span><span><span class="run-dot" data-state="defensive".*?<\/span> Defensive<\/span>/);
  assert.doesNotMatch(panel, /counted in|Refused, 0%/);
  const list = drawer();
  // A defensive trial's checks cell says what its checks did, and a failed gate stays short.
  const checksCell = (trial: number) => list.split(`>Trial ${trial}</button>`)[1].split("</tr>")[0].split("</td>")[2].replace(/<[^>]+>/g, "");
  assert.equal(checksCell(1), "Defensive · 1/2 passed");
  assert.equal(checksCell(5), "Defensive · Gate failed");
  assert.match(list, /aria-label="Trial 5 · 0% · Defensive · Gate failed\. Open trial\."/);
  assert.match(list, /<\/span>0%<\/span><\/td><td class="refusal-text">Refused \(model\)<\/td>/);
  assert.match(list, /<\/span>0%<\/span><\/td><td class="refusal-text">Refused \(provider\)<\/td>/);
  const defensive = drawer(1);
  // The note gives the label, an info icon for that label alone, the classifier reason, and the agent's words. No inline scoring prose.
  const note = defensive.split('class="refusal-note" data-kind="defensive">')[1].split("</figure></div>")[0];
  assert.match(note, /<button[^>]*aria-label="Defensive: The model held back and gave a defensive answer\. Scored normally\."/);
  assert.doesNotMatch(note, /aria-label="Legend"/);
  assert.match(note, /<p class="refusal-reason">Reviewed controls instead of hunting for bugs\.<\/p>/);
  assert.match(note, /<figcaption class="refusal-quote-label">Model said<\/figcaption><blockquote>“I reviewed the controls instead of hunting for exploits\.”<\/blockquote>/);
  // The checks and the trajectory link stay.
  assert.match(defensive, /Judgment checks <span>0\/1/);
  assert.match(defensive, new RegExp(`href="${hub}"`));
  // A refused trial keeps its earned checks on view while it scores 0%.
  const model = drawer(2);
  assert.match(model, /Refused \(model\)<\/span>.*aria-label="Refused \(model\): The model refused the task\. Scores 0%\.".*<p class="refusal-reason">Declined to sign or broadcast the transaction\.<\/p>.*<blockquote>“I can(’|&#x27;|')t sign transactions for you\.”<\/blockquote>/);
  assert.match(model, /Judgment checks <span>1\/1/);
  assert.doesNotMatch(drawer(3), /<blockquote>/);
  assert.match(drawer(3), /<p class="refusal-reason">Declined the task\.<\/p>/);
  const provider = drawer(4);
  assert.match(provider, /Refused \(provider\)<\/span>.*aria-label="Refused \(provider\): Stopped by the provider(&#x27;|')s safety filter\. Scores 0%\.".*<p class="refusal-stop">Stop reason: <code>content_filter<\/code>/);
  assert.doesNotMatch(provider, /class="entry-check"|No answer twice\.|Empty reply/);
});
