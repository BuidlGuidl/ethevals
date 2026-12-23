import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { runGuideFile, runGuideUrl } from "../src/repo";

const expected = process.argv[2];
assert.ok(expected === "demo" || expected === "empty", "Pass demo or empty.");
const html = readFileSync("out/index.html", "utf8");
assert.ok(existsSync("out/_next/static"), "The export must contain static assets.");
assert.ok(existsSync(`out/${runGuideFile}`), "The export must publish the run-evals-locally guide.");
assert.ok(readFileSync("out/robots.txt", "utf8").includes("Allow: /"), "The export must publish robots.txt.");
assert.ok(html.includes('id="leaderboard"') && html.includes('id="evals"'), "The export must contain the leaderboard and task matrix.");
assert.doesNotMatch(html, /aria-label="Which (task )?results"/, "The board must have no mode toggles.");
const hero = html.slice(html.indexOf('<header class="hero"'), html.indexOf("</header>"));
assert.ok(hero.includes('class="hero-tag">The Open Benchmark for AI on Ethereum<'), "The hero must carry the tagline.");
assert.ok(hero.includes(`href="${runGuideUrl}"`), "The hero must link the run guide on GitHub.");
assert.ok(hero.includes('class="copy-url-button"') && hero.includes("Copy prompt"), "The hero must include the Copy prompt button.");
const footer = html.slice(html.indexOf('<footer class="sitefoot"'));
assert.ok(footer.includes(`href="${runGuideUrl}"`) && footer.includes(">Run ETH Evals locally ↗</a>"), "The footer must link the run guide on GitHub.");
assert.match(html, /class="skills-tabs"[^>]*>.*?aria-pressed="true">Agent<\/button>.*?disabled=""[^>]*>Agent \+ Skills<\/button>/s,
  "The toolbar must show Agent beside a coming-soon Agent + Skills tab.");
assert.doesNotMatch(html, /class="skills-tab[^"]*"[^>]*>Model only</, "Model only must not be a board tab.");
const knowledgeNote = "All four pillars run each model with a harness.";
// The empty export has no leaderboard table, only its note.
if (expected === "demo") {
  assert.ok(html.includes('<button class="sort-button">Knowledge</button>'), "The leaderboard must have a Knowledge column.");
  assert.ok(html.indexOf('<button class="sort-button">Knowledge</button>') < html.indexOf('<button class="sort-button">Build</button>'), "Knowledge must come first.");
  assert.ok(html.includes(`aria-label="Knowledge: ${knowledgeNote} The +pp line shows harness uplift over Model only (no harness, no tools, no internet). Open any score to compare both."`),
    "The Knowledge header must have its info hint.");
}
assert.ok(html.replaceAll("<!-- -->", "").includes(`${knowledgeNote} In Knowledge, the +pp line shows harness uplift over Model only (no harness, no tools, no internet).`),
  "The scoring note must explain Knowledge.");
const comparison = readFileSync("out/compare/index.html", "utf8");
if (expected === "demo") assert.doesNotMatch(html, /role="switch"/);
else assert.match(html, /role="switch" aria-checked="true"[^>]*>.*?Include Security<\/button>/);
assert.doesNotMatch(comparison, /Include Security|aria-label="Which (task )?results"/, "Compare must omit Include Security and mode toggles.");
const compareLink = comparison.match(/<a\b[^>]*href="\/compare\/"[^>]*>Compare<\/a>/)?.[0];
assert.ok(compareLink?.includes('aria-current="page"'), "Compare must be active in the top navigation.");
if (expected === "demo") {
  assert.match(comparison, /role="switch" aria-checked="false"[^>]*>.*?Shared non-refused tasks<\/button>/);
  assert.ok(comparison.includes(`aria-label="Knowledge: ${knowledgeNote} The +pp line shows harness uplift over Model only (no harness, no tools, no internet)."`),
    "Compare must show the Knowledge info hint.");
} else {
  assert.doesNotMatch(comparison, /role="switch"/);
}
const tasks = readFileSync("out/evals/index.html", "utf8");
assert.ok(tasks.includes("<h1>Tasks</h1>") && tasks.includes('aria-label="Task counts"'));
assert.doesNotMatch(tasks, /aria-label="Filter by mode"/, "The Tasks catalog must not expose internal mode filters.");
// Both the demo catalog and the real one have tasks with a stack.
assert.ok(tasks.includes('aria-label="Filter by stack"'), "Tasks with a stack must get the stack filter.");
const tasksLink = tasks.match(/<a\b[^>]*href="\/evals\/"[^>]*>Tasks<\/a>/)?.[0];
assert.ok(tasksLink?.includes('aria-current="page"'));
const how = readFileSync("out/how-it-works/index.html", "utf8");
assert.ok(how.includes("<h1>How ETH Evals tests models on Ethereum</h1>"));
const howHero = how.slice(how.indexOf('<header class="how-hero"'), how.indexOf("</header>"));
assert.ok(!howHero.includes("Copy prompt"), "How it works hero must not duplicate the run-guide CTA.");
const sections = [...how.matchAll(/<section id="(hw-[^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(sections, ["hw-pillars", "hw-scoring", "hw-run", "hw-eval", "hw-pipe", "hw-add"]);
const modes = how.slice(how.indexOf('<section id="hw-pillars"'), how.indexOf('<section id="hw-scoring"'));
assert.ok(modes.includes("<h2>Four pillars</h2>") && modes.includes("<h3>Security</h3>") && modes.includes("<h3>Knowledge</h3>"));
assert.ok(modes.indexOf("<h3>Knowledge</h3>") < modes.indexOf("<h3>Build</h3>"), "Knowledge must come first.");
assert.ok(modes.includes("<h3>How models run</h3>") && modes.includes('class="modes-grid"'));
assert.equal((modes.match(/<article[ >]/g) ?? []).length, 2);
for (const label of ["Agent · All four pillars", "Agent + Skills · Coming soon"]) assert.ok(modes.includes(`<p class="eyebrow">${label}</p>`));
assert.ok(!how.includes("ethskills.com"), "Skills copy stays brand-neutral.");
const scoring = how.slice(how.indexOf('<section id="hw-scoring"'), how.indexOf('<section id="hw-run"'));
assert.ok(scoring.includes("<h2>Checks, refusals, and the scoreboard</h2>") && scoring.includes("Gate checks") && scoring.includes("Judgment checks"));
assert.ok(scoring.includes('class="scoring-marks"') && scoring.includes("Refused") && scoring.includes("Defensive") && scoring.includes("Rerouted"));
const howAdd = how.slice(how.indexOf('<section id="hw-add"'));
assert.ok(howAdd.includes(`href="${runGuideUrl}"`) && howAdd.includes('class="split-button"') && howAdd.includes("Copy prompt"), "How it works must link the run guide on GitHub with an inline Copy prompt button.");
for (const diagram of ["pipeline", "run"]) {
  for (const layout of ["desktop", "phone"]) assert.ok(how.includes(`class="diagram ${diagram}-diagram diagram-${layout}"`));
}
const tree = how.slice(how.indexOf('<section id="hw-eval"'), how.indexOf('<section id="hw-pipe"'));
assert.ok(tree.includes('class="eval-tree"'));
for (const file of ["task.toml", "instruction.md", "environment/", "Dockerfile", "docker-compose.yaml", "tests/", "test.sh", "judge.toml", "solution/", "solve.sh"]) assert.ok(tree.includes(file));
const run = how.slice(how.indexOf('<section id="hw-run"'), how.indexOf('<section id="hw-eval"'));
const runDiagrams = run.split(/(?=<svg class="diagram run-diagram)/).slice(1)
  .map((fragment) => fragment.slice(0, fragment.lastIndexOf("</svg>") + 6));
assert.equal(runDiagrams.length, 2);
for (const svg of runDiagrams) {
  assert.equal((svg.match(/class="container-tag"/g) ?? []).length, 2);
  assert.equal((svg.match(/class="diagram-file"/g) ?? []).length, 2);
  for (const label of ["ETH Evals", "Harbor runs it", "Decide what to run", "Score &amp; record", "One result per trial", "Verifier", "RewardKit judges", "Audit lookup check", "Post-trial classifier", "Results +", "trajectories", "instruction", "environment"]) assert.ok(svg.includes(label), `Run diagram missing label: ${label}`);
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
  // The board page leaves check reasons to each task's file, which the drawer fetches.
  // Its file is named by a hash of its content, which the page carries, so an old page never reads a newer file.
  const files = readdirSync("out/data/tasks").filter((file) => /^token-contract\.[0-9a-f]{10}\.json$/.test(file));
  assert.equal(files.length, 1, "The export must hold one file for each task.");
  assert.ok(html.includes(files[0].split(".")[1]), "The page must name the task's file by its hash.");
  const detail = JSON.parse(readFileSync(`out/data/tasks/${files[0]}`, "utf8"));
  assert.ok(Object.keys(detail.trials.agent ?? {}).length > 0, "The task file must hold its trial details.");
  // The drawer shows the instruction at once, so the board page carries it. Compare opens no drawer.
  assert.ok(html.includes("Implement the token described in the environment."));
  assert.ok(!comparison.includes("Implement the token described in the environment."));
} else {
  assert.ok(html.includes("<h3>No trials yet</h3>") && html.includes('class="matrix"'));
  assert.ok(!html.includes("Demo model") && !html.includes("<strong>Demo data</strong>"));
  assert.ok(!html.includes("mockllm/model"));
}
console.log(`PASS: ${expected} static export, leaderboard, matrix, How it works, and Compare.`);
