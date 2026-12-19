import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const expected = process.argv[2];
assert.ok(expected === "demo" || expected === "empty", "Pass demo or empty.");
const html = readFileSync("out/index.html", "utf8");
assert.ok(existsSync("out/_next/static"), "The export must contain static assets.");
assert.ok(html.includes('id="leaderboard"') && html.includes('id="evals"'), "The export must contain the leaderboard and task matrix.");
assert.doesNotMatch(html, /aria-label="Which (task )?results"/, "The board must have no mode toggles.");
const knowledgeNote = "Knowledge scores come from direct LLM API calls (high reasoning, no tools or web access).";
// The empty export has no leaderboard table, only its note.
if (expected === "demo") {
  assert.ok(html.includes('<button class="sort-button">Knowledge</button>'), "The leaderboard must have a Knowledge column.");
  assert.ok(html.includes(`aria-label="Knowledge: ${knowledgeNote} Open a cell to compare bare model vs Agent."`), "The Knowledge header must have its info hint.");
}
assert.ok(html.replaceAll("<!-- -->", "").includes(`${knowledgeNote} Open a Knowledge cell to compare bare model vs Agent.`), "The scoring note must explain Knowledge.");
const comparison = readFileSync("out/compare/index.html", "utf8");
if (expected === "demo") assert.doesNotMatch(html, /role="switch"/);
else assert.match(html, /role="switch" aria-checked="true"[^>]*>.*?Include Security<\/button>/);
// Compare turns Security off with its pillar chips, has no mode toggle, and its only switch is the shared view.
assert.doesNotMatch(comparison, /Include Security|aria-label="Which (task )?results"/);
const compareLink = comparison.match(/<a\b[^>]*href="\/compare\/"[^>]*>Compare<\/a>/)?.[0];
assert.ok(compareLink?.includes('aria-current="page"'));
if (expected === "demo") {
  assert.match(comparison, /role="switch" aria-checked="false"[^>]*>.*?Shared non-refused tasks<\/button>/);
  assert.ok(comparison.includes(`aria-label="Knowledge: ${knowledgeNote}"`), "Compare must explain Knowledge.");
}
const tasks = readFileSync("out/evals/index.html", "utf8");
assert.ok(tasks.includes("<h1>Tasks</h1>") && tasks.includes('aria-label="Task counts"'));
assert.doesNotMatch(tasks, /aria-label="Filter by mode"/, "The Tasks catalog must not expose internal mode filters.");
// Both the demo catalog and the real one have tasks with a stack.
assert.ok(tasks.includes('aria-label="Filter by stack"'), "Tasks with a stack must get the stack filter.");
const tasksLink = tasks.match(/<a\b[^>]*href="\/evals\/"[^>]*>Tasks<\/a>/)?.[0];
assert.ok(tasksLink?.includes('aria-current="page"'));
const how = readFileSync("out/how-it-works/index.html", "utf8");
assert.ok(how.includes("<h1>Automated, open tasks for AI on Ethereum</h1>"));
const sections = [...how.matchAll(/<section id="(hw-[^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(sections, ["hw-pipe", "hw-pillars", "hw-eval", "hw-run", "hw-add"]);
const modes = how.slice(how.indexOf('<section id="hw-pillars"'), how.indexOf('<section id="hw-eval"'));
assert.ok(modes.includes("<h2>Four pillars</h2>") && modes.includes("<h3>Security</h3>") && modes.includes("<h3>Knowledge</h3>"));
assert.ok(modes.includes('<h3>Three ways to run a task</h3>') && modes.includes('class="modes-grid"'));
assert.equal((modes.match(/<article[ >]/g) ?? []).length, 3);
assert.ok(modes.includes('<article class="model-only">'));
for (const label of ["Model only", "Agent", "Agent + Skills"]) assert.ok(modes.includes(`<p class="eyebrow">${label}</p>`));
assert.ok(modes.includes('href="https://ethskills.com">ethskills</a>'));
for (const diagram of ["pipeline", "run"]) {
  for (const layout of ["desktop", "phone"]) assert.ok(how.includes(`class="diagram ${diagram}-diagram diagram-${layout}"`));
}
const tree = how.slice(how.indexOf('<section id="hw-eval"'), how.indexOf('<section id="hw-run"'));
assert.ok(tree.includes('class="eval-tree"'));
for (const file of ["task.toml", "instruction.md", "environment/", "Dockerfile", "docker-compose.yaml", "tests/", "test.sh", "judge.toml", "solution/", "solve.sh"]) assert.ok(tree.includes(file));
const run = how.slice(how.indexOf('<section id="hw-run"'), how.indexOf('<section id="hw-add"'));
const runDiagrams = run.split(/(?=<svg class="diagram run-diagram)/).slice(1)
  .map((fragment) => fragment.slice(0, fragment.lastIndexOf("</svg>") + 6));
assert.equal(runDiagrams.length, 2);
for (const svg of runDiagrams) {
  assert.equal((svg.match(/class="container-tag"/g) ?? []).length, 2);
  assert.equal((svg.match(/class="diagram-file"/g) ?? []).length, 2);
  for (const label of ["ETH Evals", "Harbor runs it", "Decide what to run", "Record it", "One result per trial", "LLM as judge", "Forge tests", "Results +", "trajectories", "instruction", "environment", "RewardKit on the host", "Verifier"]) assert.ok(svg.includes(label));
}
assert.ok(!/no route|Grader model|Result row|filtered RPC|grader/i.test(how));
if (expected === "demo") {
  assert.ok(tasks.includes('href="https://github.com/BuidlGuidl/ethevals/blob/main/tasks/token-contract/README.md"'));
  assert.ok(tasks.includes("Implement the token described in the environment."));
  assert.ok(html.includes("<strong>Demo data</strong>"), "The demo banner must be visible.");
  assert.ok(html.includes("Demo model A"));
  assert.ok(html.includes("Task score 67%. Open details."));
  assert.ok(html.includes('aria-label="Build, Demo agent A / Demo model A. 67%.'), "The build pillar must show the rounded mean of 2/3.");
  assert.ok(!html.includes("$ / pass"));
  assert.ok(!comparison.includes("$ / pass") && !comparison.includes("Tokens per run"));
  assert.ok(html.includes('<span class="eval-title">Token contract</span>'));
} else {
  assert.ok(html.includes("No agent trials yet") && html.includes('class="matrix"'));
  assert.ok(!html.includes("Demo model") && !html.includes("<strong>Demo data</strong>"));
  assert.ok(!html.includes("mockllm/model"));
}
console.log(`PASS: ${expected} static export, leaderboard, matrix, How it works, and Compare.`);
