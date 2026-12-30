import { createHash } from "node:crypto";
import { formatDelta, upliftDelta } from "../components/knowledge-uplift";
import { money, percent, tokens } from "../components/scores";
import { agentKey, pillars, pillarTaskCap, withoutSecurity, type BoardData, type DisplayEval, type Pillar } from "./board";
import { isOpenWeight, quickPresets, rankAll, shortLabel } from "./compare";
import { agentModeCopy, averagingCopy, checkCopy, howLead, howTitle, markCopy, pillarScope, ruleCopy } from "./how-copy";
import { harnessLabel, modelLabel, names, stackNames, topicNames } from "./labels";
import { description } from "./metadata";
import { addTaskUrl, datasetUrl, markdownPath, rawRepo, repo, runGuideUrl, runSkillPath, siteOrigin } from "./repo";
import { boardStandings } from "./standings";

// The files the static export publishes for agents: a Markdown version of each page, llms.txt, and the Agent Skill
// for running ETH Evals locally with the two indexes that list it. scripts/build.ts writes them to public/.

const url = (path: string) => siteOrigin + path;
const link = (label: string, href: string) => `[${label}](${href})`;
const count = (value: number, noun: string) => `${value.toLocaleString("en")} ${noun}${value === 1 ? "" : "s"}`;
const cell = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|");
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");
const page = (...blocks: (string | false)[]) => `${blocks.filter(Boolean).join("\n\n")}\n`;

const links = {
  results: link("Results", url(markdownPath("/"))),
  compare: link("Compare models", url(markdownPath("/compare/"))),
  tasks: link("Tasks", url(markdownPath("/evals/"))),
  how: link("How it works", url(markdownPath("/how-it-works/"))),
  skill: link("Run ETH Evals locally", url(runSkillPath)),
  guide: link("Full guide to running locally", runGuideUrl),
  addTask: link("Add a task", addTaskUrl),
  dataset: link("Hugging Face dataset", datasetUrl),
  source: link("GitHub repository", repo),
};

const demoNote = (data: BoardData) => data.demo && "**Demo data:** invented results for a board preview.";
const weights = (model: string) => isOpenWeight(model) ? "Open-weight" : "Closed";
const noTrials = "No trials yet. No published results match the current tasks.";

function resultsPage(data: BoardData): string {
  const board = data.tables.agent;
  const agents = new Map(board.agents.map((agent) => [agentKey(agent), agent]));
  let unscored = false;
  const score = (value: number | null, missing: number) => {
    if (value === null || !missing) return percent(value);
    unscored = true;
    return `${percent(value)}*`;
  };
  const rows = rankAll(boardStandings(data), board.visible).map((key, index) => {
    const agent = agents.get(key)!, summary = board.summaries[key];
    const pillarScore = (pillar: Pillar) => score(board.pillars[pillar].cells[key].score, board.pillars[pillar].cells[key].missing);
    const security = board.pillars.security.cells[key];
    return [
      String(index + 1), modelLabel(agent.model), agent.harness ? harnessLabel(agent.harness) : "Model only", agent.effort ?? "provider default", weights(agent.model),
      score(summary.scores.overall, summary.missing), pillarScore("knowledge"),
      formatDelta(upliftDelta(data.modelOnlyKnowledge.cells[key].score, board.pillars.knowledge.cells[key].score)),
      pillarScore("build"), pillarScore("act"),
      pillarScore("security") + (security.refused ? ` (${security.refused} of ${security.total} refused)` : ""),
      money(summary.cost), tokens(summary.tokens),
    ];
  });
  return page(
    "# ETH Evals: The Open Benchmark for AI on Ethereum",
    description,
    demoNote(data),
    `${count(data.counts.evals, "task")} · ${count(data.counts.agents, "model")} · ${count(data.counts.runs, "trial")}`,
    "## Results",
    rows.length ? table(["Rank", "Model", "Harness", "Effort", "Weights", "Overall", "Knowledge", "Harness uplift", "Build", "Act", "Security", "Cost", "Tokens"], rows) : noTrials,
    rows.length > 0 && [
      `- Overall weights each pillar by task count, up to ${pillarTaskCap}. All four pillars run each model with a harness.`,
      `- Weights says whether the model's weights are public. Open-weight rows match the Open-weight group on ${links.compare}.`,
      "- Harness uplift is the Knowledge score's change over Model only (no harness, no tools, no internet), in percentage points.",
      "- A refused trial scores 0% and stays in the average.",
      "- Cost and tokens add what is known across the Agent trials in the row (excluding the judge), so tokens can cover a trial that cost leaves out. Cost is at API prices, even when a subscription paid.",
      unscored && "- \\* Some planned trials have no score yet.",
    ].filter(Boolean).join("\n"),
    "## Pillars",
    table(["Pillar", "Tasks", "What it tests"], pillars.map((pillar) => [names[pillar], String(board.pillars[pillar].evals.length), pillarScope[pillar]])),
    "## More",
    [
      `- ${links.compare}: model groups, Overall and cost without Security, and every model's score on every task`,
      `- ${links.tasks}: the task catalog`,
      `- ${links.how}: pillars, checks, and scoring`,
      `- ${links.skill}: test your own model or agent`,
      `- ${links.dataset}: every task as a Harbor task folder`,
      `- ${links.source}: tasks, runner, and saved results`,
    ].join("\n"),
  );
}

function comparePage(data: BoardData): string {
  const board = data.tables.agent, rest = withoutSecurity(data).tables.agent;
  const agents = new Map(board.agents.map((agent) => [agentKey(agent), agent]));
  const ranked = rankAll(boardStandings(data), board.visible);
  const label = (key: string) => shortLabel(agents.get(key)!, board.agents);
  // The page's group buttons. Top 5 is left out because the table already shows it.
  const groups = quickPresets(board, ranked).filter(({ name }) => name !== "Top 5");
  return page(
    "# Compare models",
    `Every model's score on every task, best Overall first. ${links.results} has each model's harness, effort, pillar scores, and tokens.`,
    demoNote(data),
    ...(ranked.length ? [
      "## Overall with and without Security",
      "Some providers refuse Security audits, and a refused trial scores 0%. Cost covers every Agent trial in the row (excluding the judge), at API prices.",
      table(["Model", "Weights", "Overall", "Cost", "Overall without Security", "Cost without Security"], ranked.map((key) => {
        const all = board.summaries[key], without = rest.summaries[key];
        return [label(key), weights(agents.get(key)!.model), percent(all.scores.overall), money(all.cost), percent(without.scores.overall), money(without.cost)];
      })),
      ...(groups.length ? ["## Groups", groups.map(({ name, keys }) => `- **${name}:** ${keys.map(label).join(", ")}`).join("\n")] : []),
      "## Results by task",
      "Task scores average trial scores. Knowledge rows show harness scores. A – means no scored trial.",
      ...pillars.filter((pillar) => board.pillars[pillar].evals.length).flatMap((pillar) => [
        `### ${names[pillar]}`,
        table(["Task", ...ranked.map(label)], board.pillars[pillar].evals.map((entry) =>
          [entry.id, ...ranked.map((key) => percent(entry.cells[key].score))])),
      ]),
    ] : [noTrials]),
  );
}

function tasksPage(tasks: DisplayEval[]): string {
  return page(
    "# Tasks",
    `Every task in ETH Evals: ${count(tasks.length, "task")}. Each one is a Harbor task folder, also in the ${links.dataset}.`,
    `A task's folder is \`${repo}/tree/main/tasks/<task>\`, and its instruction is \`${rawRepo}/tasks/<task>/instruction.md\`.`,
    ...pillars.flatMap((pillar) => {
      const inPillar = tasks.filter((task) => task.pillar === pillar).sort((a, b) => a.title.localeCompare(b.title));
      if (!inPillar.length) return [];
      const stack = inPillar.some((task) => task.stack?.length);
      return [`## ${names[pillar]} (${inPillar.length})`, table(["Task", "Topic", ...(stack ? ["Stack"] : []), "Description"],
        inPillar.map((task) => [task.id, topicNames[task.topic],
          ...(stack ? [task.stack?.map((value) => stackNames[value]).join(", ") || "–"] : []), task.description]))];
    }),
  );
}

function howPage(): string {
  const bullets = (entries: readonly (readonly [string, string])[]) => entries.map(([lead, text]) => `- **${lead}** ${text}`).join("\n");
  return page(
    `# ${howTitle}`, howLead,
    "## Four pillars", bullets(pillars.map((pillar) => [`${names[pillar]}:`, pillarScope[pillar]] as const)),
    "## How models run", agentModeCopy,
    "## Checks and scoring", bullets(checkCopy), averagingCopy,
    table(["Mark", "What happened", "How it scores"], Object.values(markCopy).map(({ name, what, scores }) => [name, what, scores])),
    "## Rules every trial follows", bullets(ruleCopy),
    "## Go further", `- ${links.skill}\n- ${links.addTask}`,
  );
}

function llmsText(): string {
  return page(
    "# ETH Evals",
    `> The open benchmark for AI on Ethereum. ${description}`,
    "Each page also returns Markdown at its normal URL for requests that send `Accept: text/markdown`.",
    "## Results",
    [
      `- ${links.results}: the leaderboard, with each model's harness, effort, open or closed weights, Overall and pillar scores, cost, and tokens`,
      `- ${links.compare}: model groups (Anthropic, OpenAI, Open-weight), Overall and cost with and without Security, and every model's score on every task`,
      `- ${links.tasks}: the task catalog by pillar, and where to read each instruction`,
    ].join("\n"),
    "## Docs",
    [
      `- ${links.how}: pillars, harnesses, checks, and scoring`,
      `- ${links.skill}: the skill for running one task or the full suite with your own model or agent`,
      `- ${links.guide}: custom \`/v1\` endpoints, other harnesses, the judge, and submitting results`,
      `- ${links.addTask}: write a new task`,
    ].join("\n"),
    "## Data",
    [
      `- ${links.dataset}: every task as a Harbor task folder`,
      `- ${links.source}: tasks, runner, site, and one JSON row per saved trial in \`results/rows.jsonl\``,
    ].join("\n"),
  );
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// Every file by its path on the site. `skill` is the text of docs/run-evals-locally/SKILL.md, published as it is. The indexes
// take its name and description from its frontmatter.
export function agentFiles(data: BoardData, tasks: DisplayEval[], skill: string): Record<string, string> {
  const [, skillName, skillDescription] = skill.match(/^---\nname: (.+)\ndescription: (.+)\n---\n/) ?? [];
  if (!skillName || !skillDescription) throw new Error("SKILL.md must start with frontmatter: name, then description, each on one line.");
  return {
    [markdownPath("/")]: resultsPage(data),
    [markdownPath("/compare/")]: comparePage(data),
    [markdownPath("/evals/")]: tasksPage(tasks),
    [markdownPath("/how-it-works/")]: howPage(),
    "/llms.txt": llmsText(),
    [runSkillPath]: skill,
    "/.well-known/agent-skills/index.json": json({
      $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
      skills: [{ name: skillName, type: "skill-md", description: skillDescription, url: runSkillPath,
        digest: `sha256:${createHash("sha256").update(skill).digest("hex")}` }],
    }),
    "/.well-known/ai-catalog.json": json({
      specVersion: "0.9",
      host: { displayName: "ETH Evals", identifier: "ethevals.com", documentationUrl: url("/llms.txt") },
      entries: [{
        identifier: `urn:air:ethevals.com:${skillName}:skill`, displayName: "Run ETH Evals locally",
        type: "application/agent-skills+md", url: url(runSkillPath), description: skillDescription,
        representativeQueries: [
          "test my model on Ethereum tasks",
          "run ETH Evals on my own machine",
          "compare my local model with the ETH Evals leaderboard",
        ],
      }],
    }),
  };
}
