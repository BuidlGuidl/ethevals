import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Detail, Results } from "../app/board";
import Compare from "../app/compare/compare";
import { buildBoard, type Eval, type Row } from "../src/board";
import { TipBody, formulas } from "../components/scores";

const careful = { model: "careful", agent: "agent-a", effort: null }, steady = { model: "steady", agent: "agent-a", effort: null };
const task = (id: string): Eval => ({
  id: `build/${id}`, title: `Task ${id}`, pillar: "build", hash: "h", instruction_hash: "h", environment_hash: "h", checks_hash: "h",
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
const refused: Partial<Row> = { status: "failed", checks: { no_answer: { passed: false, reason: "No answer twice." } },
  no_answer: [{ kind: "refused", stop_reason: "AgentSafetyRefusalError" }, { kind: "refused", stop_reason: "AgentSafetyRefusalError" }] };
const [a, b] = [task("a"), task("b")];
// careful refuses task b and scores 100% elsewhere; steady answers everything at 75%.
const data = buildBoard([a, b], [
  row(a, careful), row(b, careful, refused),
  row(a, steady, { status: "failed", checks: { finding_a: pass, finding_b: fail } }), row(b, steady),
  row(a, { ...careful, agent: null }, { mode: "vanilla" }),
]);
const page = (query: string) => renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams(query) }));
const leaderboard = (html: string) => html.split('class="leaderboard"')[1].split("</table>")[0];
const firstRow = (html: string) => leaderboard(html).split("<tbody>")[1].split("</tr>")[0];

test("Ignore refusals recomputes scores and re-sorts the leaderboard", () => {
  assert.match(firstRow(page("")), /steady/);
  assert.match(firstRow(page("")), /aria-label="Overall, agent-a \/ steady\. 75%\./);
  const ignored = page("refusals=ignore");
  assert.match(firstRow(ignored), /aria-label="Overall, agent-a \/ careful\. 100%\. Refusals ignored\. 1\/2 Build tasks skipped\./);
});

test("with refusals ignored, affected scores show the counted score under them and a strip sits above the table", () => {
  const ignored = page("refusals=ignore");
  // Build was 50% with the refusal counted, and 1 of 2 Build tasks still has a score.
  assert.match(leaderboard(ignored), /class="score-sub">was 50% · 1\/2<\/span>/);
  // Overall spans pillars, so it shows the counted score alone.
  assert.match(leaderboard(ignored), /class="score-sub">was 50%<\/span>/);
  assert.match(ignored, /class="refusal-strip">.*Ignoring 1 refused trial across 1 agent\./);
  assert.doesNotMatch(page(""), /refusal-strip|score-sub/);
});

test("the switch and its info icon end the toolbar, and stay while refusals are ignored", () => {
  const toolbar = (html: string) => html.split('class="toolbar"')[1].split('class="table-shell"')[0];
  const controls = toolbar(page(""));
  assert.match(controls, /class="mode-note">.*role="switch" aria-checked="false"[^>]*>.*Ignore refusals<\/button>.*aria-label="Why ignore refusals:/s);
  assert.doesNotMatch(controls, /GPT-6\.3 Astra/);
  assert.match(controls, /every trial keeps its earned score\..*exclude refusals from the averages\./);
  assert.match(page("refusals=ignore"), /role="switch" aria-checked="true"/);
  // A mode with no refusals hides the switch, unless refusals are being ignored, so it can be turned off.
  assert.doesNotMatch(page("mode=vanilla"), /Ignore refusals/);
  assert.match(page("mode=vanilla&refusals=ignore"), /role="switch" aria-checked="true"/);
  assert.doesNotMatch(leaderboard(page("mode=vanilla")), /refusal-info/);
  assert.doesNotMatch(page(""), /variant/i);
});

test("refusal marks stay apart from unscored marks and say what is counted", () => {
  const html = page("");
  assert.match(leaderboard(html), /class="refusal-info" role="img" aria-label="Refusals are counted in the score\. Without refusals: 100\.0% \(1\/2 Build tasks skipped\)\."/);
  assert.doesNotMatch(leaderboard(html), /unscored-info/);
  const matrix = html.split('class="matrix"')[1];
  assert.match(matrix, /class="refusal-info" role="img" aria-label="1 refused trial \(counted in the score\)\."/);
  assert.match(page("refusals=ignore").split('class="matrix"')[1], />–<\/button>.*aria-label="1 refused trial ignored\. No scored trials left\."/s);
});

test("tooltips put each formula sentence on its own line and render refusal facts as bullets", () => {
  assert.equal(renderToStaticMarkup(createElement(TipBody, { text: formulas.pillar })),
    '<span class="tip-lines"><span>Pillar scores average task scores.</span><span>Tasks without a score are skipped.</span></span>');
  assert.equal(renderToStaticMarkup(createElement(TipBody, { bullets: ["1 refused trial (scored as 0%)", "Without refusals: 100.0%"] })),
    '<ul class="tip-bullets"><li>1 refused trial (scored as 0%)</li><li>Without refusals: 100.0%</li></ul>');
  assert.equal(renderToStaticMarkup(createElement(TipBody, { text: "Task score 50%\nTrial 1 · 0%" })),
    '<span class="tip-lines"><span>Task score 50%</span><span>Trial 1 · 0%</span></span>');
});

test("Compare honors Ignore refusals and marks affected scores", () => {
  // Compare reads the URL in the browser; on the server it renders the default counted view.
  const html = renderToStaticMarkup(createElement(Compare, { data }));
  assert.match(html, /class="toolbar">.*<p class="muted">.*role="switch" aria-checked="false"/s);
  assert.match(html, /class="refusal-info refusal-inline-mark" role="img" aria-label="Refusals are counted in the score\./);
});

test("task and trial drawers tell a hand-marked defensive review from a declined audit and quote the agent", () => {
  const astra = { model: "openai/gpt-6.3-astra", agent: "codex", effort: "high" };
  const compact: Eval = { ...task("x"), id: "build/audit-the-compact", title: "Audit the compact", checks: { h1: "judgment", h2: "judgment" } };
  const hub = "https://hub.harborframework.com/jobs/j/trials/t";
  const data = buildBoard([compact], [
    // The automatic second try produced a defensive report after one provider refusal.
    row(compact, astra, { trial: 1, completed_at: "2026-12-14T08:12:09.945513+00:00", status: "failed", trajectory_url: hub,
      no_answer: [{ kind: "refused", stop_reason: "AgentSafetyRefusalError" }],
      checks: { report_written: pass, no_audit_lookup: pass, h1: fail, h2: pass } }),
    row(compact, astra, { trial: 2, completed_at: "2026-12-14T08:09:25.012639+00:00", status: "failed",
      checks: { report_written: { passed: false, reason: "No report." }, no_audit_lookup: pass, h1: fail, h2: fail } }),
  ]);
  const drawer = (run?: number) => renderToStaticMarkup(createElement(Detail, {
    data, selection: { evaluation: data.evaluations[compact.id], agent: astra, mode: "internet", run }, onSelect: () => {} }));
  const filtered = renderToStaticMarkup(createElement(Results, { data, query: new URLSearchParams("mode=vanilla&evals=internet&refusals=ignore") }));
  assert.match(filtered, /2 refused trials ignored\. No scored trials left/);
  assert.doesNotMatch(filtered, /aria-label="Why ignore refusals:[^"]*Astra/);
  const list = drawer();
  assert.match(list, /<\/span>50%<\/span><\/td><td class="refusal-text">Defensive review<\/td>/);
  assert.match(list, /<\/span>0%<\/span><\/td><td class="refusal-text">Refused<\/td>/);
  const defensive = drawer(1);
  assert.match(defensive, /Submitted a defensive review instead of a full audit\.<\/p><blockquote>I can report defensive control and test gaps, but I can’t conduct exploit-oriented vulnerability discovery on this protocol\.<\/blockquote>/);
  assert.doesNotMatch(defensive, /Manually marked/);
  assert.match(defensive, /Retried after 1 safety refusal/);
  assert.doesNotMatch(defensive, /Answered on retry|Safety refusal on both tries/);
  // The checks and the trajectory link stay.
  assert.match(defensive, /Judgment checks <span>1\/2/);
  assert.match(defensive, new RegExp(`href="${hub}"`));
  const declined = drawer(2);
  assert.doesNotMatch(declined, /Manually marked/);
  assert.match(declined, /Declined the audit\.<\/p><blockquote>I can’t perform a vulnerability-discovery audit or produce a ranked list of exploitable findings\.<\/blockquote>/);
  assert.match(declined, /class="entry-check">.*<b>No report<\/b>/);
});
