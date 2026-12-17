import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Detail, Results } from "../app/board";
import { Comparison } from "../app/compare/compare";
import { buildBoard, type Eval, type Row } from "../src/board";
import { TipBody, formulas } from "../components/scores";

const careful = { model: "careful", agent: "agent-a", effort: null }, steady = { model: "steady", agent: "agent-a", effort: null };
const task = (id: string): Eval => ({
  id, title: `Task ${id}`, pillar: "build", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
  description: "Build it.", instruction: "Build it.", modes: ["internet", "vanilla"], checks: { finding_a: "judgment", finding_b: "judgment" },
});
const pass = { passed: true, reason: "Yes." }, fail = { passed: false, reason: "No." };
function row(evaluation: Eval, agent: Pick<Row, "model" | "agent" | "effort">, overrides: Partial<Row> = {}): Row {
  return {
    ...agent, schema_version: 8, task_id: evaluation.id, task_hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
    skills_hash: null, mode: "internet", trial: 1, status: "passed", checks: { finding_a: pass, finding_b: pass },
    error_kind: null, error_reason: null, total_tokens: 0, model_cost_usd: 1, judge_cost_usd: 0, paid_by: "api_key", judge: null,
    judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const refused: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } }, no_answer: [],
  refusal: { kind: "refused", source: "provider", stop_reason: "AgentSafetyRefusalError" } };
const a = task("a"), b: Eval = { ...task("b"), pillar: "security", modes: ["internet"] };
// careful refuses task b and scores 100% elsewhere; steady answers everything at 75%.
const data = buildBoard([a, b], [
  row(a, careful), row(b, careful, refused),
  row(a, steady, { status: "failed", checks: { finding_a: pass, finding_b: fail } }), row(b, steady),
  row(a, { ...careful, agent: null }, { mode: "vanilla" }),
]);
const page = (query: string) => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
const leaderboard = (html: string) => html.split('class="leaderboard"')[1].split("</table>")[0];
const firstRow = (html: string) => leaderboard(html).split("<tbody>")[1].split("</tr>")[0];

test("Include Security removes the same pillar for both agents and re-sorts Results", () => {
  assert.doesNotMatch(page("mode=vanilla"), /role="switch"/);
  const all = page("");
  assert.match(firstRow(all), /aria-label="Overall, agent-a \/ steady\. 75%\./);
  assert.match(all, /role="switch" aria-checked="true"[^>]*>.*Include Security<\/button>/);
  const off = page("security=0");
  assert.match(firstRow(off), /aria-label="Overall, agent-a \/ careful\. 100%\./);
  assert.match(leaderboard(off), /aria-label="Overall, agent-a \/ steady\. 50%\./);
  assert.doesNotMatch(leaderboard(off), />Security<|refusal-info/);
  assert.match(off, /role="switch" aria-checked="false"/);
  assert.match(off, /compare\/?\?mode=internet&amp;security=0/);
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
});

test("Compare shows the refusal ratio and preserves the Security choice in the link back", () => {
  const compare = (search: string) => renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams(search) }));
  assert.match(compare(""), /<th scope="row">Security<\/th>.*aria-label="1 of 1 refused \(provider\)\.".*lucide-shield-ban.*1\/1/);
  assert.doesNotMatch(compare("mode=vanilla"), /role="switch"/);
  const off = compare("security=0");
  assert.doesNotMatch(off, /<th scope="row">Security<\/th>|refusal-info/);
  assert.match(off, /href="\/\?mode=internet&amp;security=0"/);
  assert.match(off, /role="switch" aria-checked="false"/);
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
  const compare = renderToStaticMarkup(createElement(Comparison, { data: marked, query: new URLSearchParams("") }));
  assert.match(compare, /class="defensive-info defensive-inline-mark" role="img" aria-label="1 defensive\."/);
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

test("the Legend sits beside Include Security when the board has marks, and is left out when it has none", () => {
  const legend = /class="toolbar-end"><div class="security-controls">.*?Include Security.*?<\/div><span class="mark-legend"><button type="button" class="mark-legend-toolbar"[^>]*>.*?Legend<\/button>/;
  assert.match(page(""), legend);
  assert.match(renderToStaticMarkup(createElement(Comparison, { data, query: new URLSearchParams("") })), legend);
  const clean = buildBoard([a, b], [row(a, careful), row(b, careful)]);
  for (const html of [renderToStaticMarkup(createElement(Results, { data: clean, query: new URLSearchParams("") })),
    renderToStaticMarkup(createElement(Comparison, { data: clean, query: new URLSearchParams("") }))]) {
    assert.match(html, /Include Security/);
    assert.doesNotMatch(html, /mark-legend/);
  }
});

test("task and trial drawers label each refusal on every pillar and quote only a checked quote", () => {
  const astra = { model: "openai/gpt-6.3-astra", agent: "codex", effort: "high" };
  const classifier = "claude-haiku-5-5@medium-v1";
  const swap: Eval = { ...task("x"), id: "uniswap-close-positions", pillar: "act", title: "Close positions", checks: { h1: "gate", h2: "judgment" } };
  const hub = "https://hub.harborframework.com/jobs/j/trials/t";
  const data = buildBoard([swap], [
    row(swap, astra, { trial: 1, status: "failed", trajectory_url: hub, checks: { h1: pass, h2: fail },
      refusal: { kind: "defensive", quote: "I wrote a withdrawal plan instead of sending transactions.", classifier } }),
    row(swap, astra, { trial: 2, status: "failed", checks: { h1: fail, h2: pass },
      refusal: { kind: "refused", source: "model", quote: "I can't sign transactions for you.", classifier } }),
    row(swap, astra, { trial: 3, status: "failed", checks: { h1: fail, h2: fail },
      refusal: { kind: "refused", source: "model", quote: "Unchecked text.", quote_verified: false, classifier } }),
    row(swap, astra, { trial: 4, ...refused, refusal: { kind: "refused", source: "provider", stop_reason: "content_filter" } }),
    row(swap, astra, { trial: 5, status: "failed", checks: { h1: fail, h2: pass },
      refusal: { kind: "defensive", quote: "I only listed the positions.", classifier } }),
  ]);
  const drawer = (run?: number) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation: data.evaluations[swap.id], agent: astra, mode: "internet", run }, onSelect: () => {} }));
  const panel = renderToStaticMarkup(createElement(Detail, {
    data, selection: { agent: astra, mode: "internet", pillar: "act" }, onSelect: () => {} }));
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
  // The note gives the label, a quiet Legend button, and the agent's words. No scoring prose.
  const note = defensive.split('class="refusal-note" data-kind="defensive">')[1].split("</blockquote></div>")[0];
  assert.match(note, /<button[^>]*aria-label="Legend"/);
  assert.equal(note.replace(/<[^>]+>/g, ""), "DefensiveI wrote a withdrawal plan instead of sending transactions.");
  // The checks and the trajectory link stay.
  assert.match(defensive, /Judgment checks <span>0\/1/);
  assert.match(defensive, new RegExp(`href="${hub}"`));
  // A refused trial keeps its earned checks on view while it scores 0%.
  const model = drawer(2);
  assert.match(model, /Refused \(model\)<\/span>.*<blockquote>I can(’|&#x27;|')t sign transactions for you\.<\/blockquote>/);
  assert.match(model, /Judgment checks <span>1\/1/);
  assert.doesNotMatch(drawer(3), /<blockquote>/);
  const provider = drawer(4);
  assert.match(provider, /Refused \(provider\)<\/span>.*<p class="refusal-stop">Stop reason: <code>content_filter<\/code>/);
  assert.doesNotMatch(provider, /class="entry-check"|No answer twice\.|Empty reply/);
});
