import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, copyFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { siteRoot } from "../src/paths";
import { currentRows, loadBoard, loadCatalog, loadSkillsBoard, pairedSkillsRows, parseRows } from "../src/load";
import { readMatrix, readTaskDetail } from "../src/payload";
import { splitBoard, splitSkills } from "../src/split";
import { agentFiles } from "../src/agent-files";

// The board pages carry each model's totals and no tasks or trials, so they stay small. One over this budget has task
// data in it again. X (Twitter) skips link previews for pages over 2 MB.
const htmlBudget = 250_000;

const published = (root: string, file: string) => path.join(siteRoot, root, file);

// Markdown pages, llms.txt, and the Agent Skill files (src/agent-files.ts), by their path on the site.
function writeAgentFiles(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(published("public", name)), { recursive: true });
    writeFileSync(published("public", name), text);
  }
}

// The files that the board pages and the skills page fetch: every task's scores, and each model's trial details on each task.
function writeDataFiles({ shell, files }: ReturnType<typeof splitBoard>) {
  // The browser checks every file it loads. One it would refuse must stop the build here.
  for (const [url, text] of Object.entries(files)) {
    if (!(url === shell.matrix ? readMatrix : readTaskDetail)(JSON.parse(text))) throw new Error(`${url}: the page would refuse this file.`);
    const file = published("public", decodeURIComponent(url));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function build() {
  const repoRoot = path.dirname(siteRoot);
  if (process.env.ETHEVALS_DEMO !== "1") {
    run("uv", ["run", "ethevals", "catalog", "--output", path.join(siteRoot, ".catalog")], repoRoot);
  }
  // Earlier builds copied the run guide here, and Git ignores it, so an old checkout would still export it.
  rmSync(path.join(siteRoot, "public/run-evals-locally.md"), { force: true });
  const destination = path.join(siteRoot, "public/trajectories");
  rmSync(destination, { recursive: true, force: true });
  const rowsFile = path.resolve(siteRoot, process.env.ETHEVALS_DEMO === "1" ? "demo/rows.jsonl" : process.env.ETHEVALS_ROWS || "../results/rows.jsonl");
  const catalog = loadCatalog(path.join(siteRoot, process.env.ETHEVALS_DEMO === "1" ? "demo/catalog.json" : ".catalog/catalog.json"));
  if (existsSync(rowsFile)) {
    const rows = parseRows(readFileSync(rowsFile, "utf8"), rowsFile, catalog.evals);
    // The skills page links the trials it pairs, and most of those are on the board too.
    for (const row of new Set([...currentRows(rows, catalog), ...pairedSkillsRows(rows, catalog)])) {
      if (!row.trajectory_url?.startsWith("/trajectories/")) continue;
      if (!/^\/trajectories\/[\w-]+\.json$/.test(row.trajectory_url) || !row.trajectory_file) {
        throw new Error(`${rowsFile}: local trajectory links require a JSON filename and trajectory_file.`);
      }
      mkdirSync(destination, { recursive: true });
      copyFileSync(path.resolve(path.dirname(rowsFile), row.trajectory_file), path.join(destination, path.basename(row.trajectory_url)));
    }
  }
  const board = loadBoard();
  rmSync(published("public", "data"), { recursive: true, force: true });
  mkdirSync(published("public", "data/trials"), { recursive: true });
  writeDataFiles(splitBoard(board));
  // Without a pair, the skills page says so and fetches nothing.
  const skills = loadSkillsBoard();
  if (skills.board.counts.runs) writeDataFiles(splitSkills(skills));
  const forAgents = agentFiles(board, catalog.evals, readFileSync(path.join(repoRoot, "docs/run-evals-locally/SKILL.md"), "utf8"));
  writeAgentFiles(forAgents);
  const command = process.argv[2] ?? "build";
  run("pnpm", ["exec", "next", command, ...process.argv.slice(3)], siteRoot);
  if (command === "build") {
    for (const file of ["robots.txt", "sitemap.xml", "data/trials"]) {
      if (!existsSync(path.join(siteRoot, "out", file))) throw new Error(`out/${file}: missing from the export.`);
    }
    for (const [name, text] of Object.entries(forAgents)) {
      if (!existsSync(published("out", name)) || readFileSync(published("out", name), "utf8") !== text) throw new Error(`out${name}: missing from the export or stale.`);
    }
    for (const page of ["index.html", "compare/index.html", "skills/index.html"]) {
      const bytes = statSync(path.join(siteRoot, "out", page)).size;
      console.log(`out/${page}: ${bytes.toLocaleString("en")} bytes (budget ${htmlBudget.toLocaleString("en")}).`);
      if (bytes >= htmlBudget) throw new Error(`out/${page}: ${bytes} bytes is over the ${htmlBudget} byte budget.`);
    }
  }
}

build();
