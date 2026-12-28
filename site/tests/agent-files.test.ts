import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { agentFiles } from "../src/agent-files";
import { buildBoard, type Agent, type Eval, type Row } from "../src/board";
import { siteRoot } from "../src/paths";

const gas: Eval = {
  id: "gas", hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current", title: "Gas",
  pillar: "knowledge", answer: true, topic: "solidity-evm", description: "Know gas | storage costs.",
  instruction: "What does a cold SLOAD cost?", modes: ["agent", "model-only"],
};
const token: Eval = { ...gas, id: "token", title: "Token", pillar: "build", answer: false, topic: "tokens", stack: ["contracts"],
  description: "Build a token.", modes: ["agent"], checks: { works: "gate", events: "judgment" } };
const nft: Eval = { ...token, id: "nft", title: "Nft", description: "Build an NFT." };
const vault: Eval = { ...token, id: "vault", title: "Vault", pillar: "security", topic: "vaults", description: "Audit a vault." };
const tasks = [gas, token, nft, vault];
const a = { model: "openrouter/z-ai/glm-5.3", harness: "codex", effort: "high" };
// A closed model on the same provider as the open ones.
const b = { model: "openrouter/google/gemini-4-neon", harness: "claude-code", effort: null };
const c = { model: "openrouter/deepseek/deepseek-v4.1-flash-1214", harness: "opencode", effort: "high" };

function row(task: Eval, agent: Agent, checks: Record<string, boolean>, overrides: Partial<Row> = {}): Row {
  return {
    schema_version: 8, task_id: task.id, task_hash: "current", instruction_hash: "current", environment_hash: "current", checks_hash: "current",
    skills_hash: null, ...agent, mode: agent.harness ? "agent" : "model-only", trial: 1,
    status: Object.values(checks).every(Boolean) ? "passed" : "failed",
    checks: Object.fromEntries(Object.entries(checks).map(([name, passed]) => [name, { passed, reason: "Checked." }])),
    error_kind: null, error_reason: null, total_tokens: 1000, model_cost_usd: 0.5, judge_cost_usd: 0, paid_by: "api_key",
    judge: null, judge_paid_by: null, cost_source: "harbor", total_seconds: 1, working_seconds: 1, trajectory_url: null, limit: null, ...overrides,
  };
}
const good = { works: true, events: true }, half = { works: true, events: false }, gated = { works: false, events: true };

// Protects the scores an agent reads in place of the page. A column swap, a wrong sort, uplift against the wrong mode, a
// closed model listed as open-weight, a cost that keeps Security in, or a dropped refusal or unscored note turns it red. The page tests read rendered HTML, so none of them sees this file.
test("the Markdown pages give agents the board's scores", () => {
  const board = buildBoard(tasks, [
    // Knowledge 100%, Build 50%, Security 0%: Overall weights 1, 2, and 1 tasks, so 50%.
    row(gas, a, { answer: true }), row(gas, { ...a, harness: null }, { answer: false }),
    row(token, a, half), row(nft, a, half),
    row(vault, a, { works: false, events: false }, { refusal: { kind: "refused", source: "provider", stop_reason: "safety" } }),
    // Knowledge 0%, Build 100% on one of two tasks, Security 100%: Overall 75%, with a trial still to run.
    row(gas, b, { answer: false }), row(token, b, good), row(vault, b, good),
    // Knowledge 100%, Build 0%, Security 50%: Overall (100 + 0 + 50) / 4. The audit costs $2.00 of its $3.50.
    row(gas, c, { answer: true }), row(token, c, gated), row(nft, c, gated), row(vault, c, half, { model_cost_usd: 2 }),
  ], false, 1);
  const files = agentFiles(board, tasks, "---\nname: skill\ndescription: A skill.\n---\n");

  const results = files["/index.md"].split("\n").filter((line) => /^\| (Rank|\d)/.test(line));
  assert.deepEqual(results, [
    "| Rank | Model | Harness | Effort | Weights | Overall | Knowledge | Harness uplift | Build | Act | Security | Cost | Tokens |",
    "| 1 | Gemini 4 Neon | Claude Code | provider default | Closed | 75%* | 0% | – | 100%* | – | 100% | $1.50 | 3K |",
    "| 2 | GLM 5.3 | Codex | high | Open-weight | 50% | 100% | +100pp | 50% | – | 0% (1 of 1 refused) | $2.00 | 4K |",
    "| 3 | DeepSeek V4.1 Flash 1214 | OpenCode | high | Open-weight | 38% | 100% | – | 0% | – | 50% | $3.50 | 4K |",
  ]);
  assert.ok(files["/index.md"].includes("Some planned trials have no score yet."));

  const compare = files["/compare/index.md"].split("\n");
  // Without Security: Gemini (0 + 2×100) / 3, GLM (100 + 2×50) / 3, DeepSeek (100 + 0) / 3.
  assert.deepEqual(compare.slice(compare.findIndex((line) => line.startsWith("| Model |")), compare.indexOf("## Results by task")), [
    "| Model | Weights | Overall | Cost | Overall without Security | Cost without Security |",
    "| --- | --- | --- | --- | --- | --- |",
    "| Gemini 4 Neon | Closed | 75% | $1.50 | 67% | $1.00 |",
    "| GLM 5.3 | Open-weight | 50% | $2.00 | 67% | $1.50 |",
    "| DeepSeek V4.1 Flash 1214 | Open-weight | 38% | $3.50 | 33% | $1.50 |",
    "",
    "## Groups",
    "",
    "- **Open-weight:** GLM 5.3, DeepSeek V4.1 Flash 1214",
    "",
  ]);
  assert.ok(compare.includes("| Task | Gemini 4 Neon | GLM 5.3 | DeepSeek V4.1 Flash 1214 |") && compare.includes("| nft | – | 50% | 0% |"));

  // An agent that starts at llms.txt picks a page from these lines alone.
  const pointer = (file: string) => files["/llms.txt"].split("\n").find((line) => line.includes(`(https://ethevals.com${file})`)) ?? "";
  for (const topic of [/open or closed weights/i, /pillar scores/i, /cost/i, /tokens/i]) assert.match(pointer("/index.md"), topic);
  for (const topic of [/groups/i, /open-weight/i, /overall and cost with and without security/i, /every task/i]) assert.match(pointer("/compare/index.md"), topic);

  // A pipe in a description would break the table's columns.
  assert.ok(files["/evals/index.md"].includes("| gas | Solidity & EVM | Know gas \\| storage costs. |"));
  assert.ok(files["/evals/index.md"].includes("| token | Tokens | Contracts | Build a token. |"));
});

interface Route { src: string; handle?: undefined; has?: { type: string; key: string; value: string }[]; dest?: string; status?: number; headers?: Record<string, string>; continue?: boolean }

// Vercel's order: each matching route adds its headers, and the first one without `continue` ends the search,
// with a file or a redirect. The routes after "hit" add their headers only once Vercel has found that file.
function request(pathname: string, accept: string, exported = true) {
  const { routes } = JSON.parse(readFileSync(path.join(siteRoot, "vercel.json"), "utf8")) as { routes: (Route | { handle: string })[] };
  const hit = routes.findIndex((route) => route.handle === "hit");
  const before = routes.slice(0, hit) as Route[], after = routes.slice(hit + 1) as Route[];
  const headers: Record<string, string> = {};
  let file = pathname;
  for (const route of before) {
    const match = pathname.match(new RegExp(route.src));
    if (!match || !(route.has ?? []).every(({ type, key, value }) => type === "header" && key === "accept" && new RegExp(`^${value}$`).test(accept))) continue;
    Object.assign(headers, route.headers);
    if (route.status) return { status: route.status, headers };
    if (!route.continue) {
      file = route.dest!.replace("$1", match[1]);
      break;
    }
  }
  for (const route of after) if (exported && new RegExp(route.src).test(file)) Object.assign(headers, route.headers);
  return { file, headers };
}

// Protects which file a request gets. A route that sends browsers Markdown, or agents HTML, ignores a refused q=0, or drops Vary so a
// cache mixes the two, turns it red. Only a deployment runs these routes, so no build check catches that.
test("agents that ask for Markdown get it, and browsers keep HTML", () => {
  const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
  const wantsMarkdown = ["text/markdown", "Text/Markdown", "text/markdown; charset=utf-8", "text/markdown, text/html;q=0.9",
    "text/html;q=0.9, text/markdown;q=1.0", "text/html,text/markdown;q=0.001,*/*;q=0.1", "text/markdown;variant=GFM;q=0.5"];
  // A zero q refuses Markdown outright (RFC 9110, section 12.4.2), and a longer type name is another type.
  const wantsHtml = [browser, "*/*", "", "text/html, text/markdown;q=0", "text/markdown;q=0.000, text/html", "text/markdown; Q=0.0",
    "text/markdown;charset=utf-8;q=0", "text/markdowntest", "text/markdown-extra, text/html", "x-text/markdown"];
  const files = { "/": "/index.md", "/compare/": "/compare/index.md", "/compare": "/compare/index.md",
    "/evals/": "/evals/index.md", "/how-it-works/": "/how-it-works/index.md" };
  for (const [page, markdown] of Object.entries(files)) {
    for (const accept of wantsMarkdown) assert.equal(request(page, accept).file, markdown, accept);
    for (const accept of wantsHtml) assert.equal(request(page, accept).file, page, accept);
    for (const accept of ["text/markdown", browser]) {
      const { headers } = request(page, accept);
      assert.equal(headers.Vary, "Accept");
      assert.equal(headers["Cache-Control"], undefined);
      assert.match(headers.Link, /<\/llms\.txt>; rel="describedby"/);
    }
  }
  for (const other of ["/llms.txt", "/.well-known/agent-skills/run-evals-locally/SKILL.md", "/robots.txt"]) {
    assert.deepEqual(request(other, "text/markdown"), { file: other, headers: {} });
  }
});

// Protects prompts people copied while the site served the guide at this address. Without the redirect they reach a 404.
test("the guide's old address redirects to the skill for good", () => {
  for (const accept of ["*/*", "text/markdown"]) {
    assert.deepEqual(request("/run-evals-locally.md", accept),
      { status: 308, headers: { Location: "/.well-known/agent-skills/run-evals-locally/SKILL.md" } });
  }
});

// Protects how long browsers keep a data file. Caching a name without a hash, or a missing file, would leave readers with an old
// or absent file for a year, and dropping the header makes every visit check each file again. Only a deployment sends these headers.
test("browsers keep the data files named by their content, and nothing else", () => {
  const cached = { "Cache-Control": "public, max-age=31536000, immutable" };
  for (const file of ["/data/matrix.0123456789.json", "/data/trials/token-governor.12.abcdef0123.json", "/data/skills/trials/token-governor.0.abcdef0123.json"]) {
    assert.deepEqual(request(file, "*/*"), { file, headers: cached });
    // A page from an older build asks for a file that is gone.
    assert.deepEqual(request(file, "*/*", false), { file, headers: {} });
  }
  for (const file of ["/data/matrix.json", "/data/trials/token-governor.12.json", "/data/matrix.0123456789.json.txt", "/matrix.0123456789.json"]) {
    assert.deepEqual(request(file, "*/*"), { file, headers: {} });
  }
});
