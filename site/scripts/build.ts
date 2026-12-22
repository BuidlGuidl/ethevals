import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, copyFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { siteRoot } from "../src/paths";
import { currentRows, loadBoard, loadCatalog, parseRows } from "../src/load";
import { taskDetailPath } from "../src/payload";
import { serializeDetail, splitBoard } from "../src/split";
import { runGuideFile } from "../src/repo";

// X (Twitter) skips link previews for pages over 2 MB. Keep the board pages well under that.
const htmlBudget = 1_800_000;

// Each task's instruction and drawer-only trial details, fetched when the drawer opens the task.
function writeTaskDetails() {
  const folder = path.join(siteRoot, "public/data");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(path.join(folder, "tasks"), { recursive: true });
  const { page, details } = splitBoard(loadBoard());
  for (const [id, detail] of Object.entries(details)) {
    const file = path.join(siteRoot, "public", decodeURIComponent(taskDetailPath(id, page.evaluations[id].detailHash!)));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, serializeDetail(detail));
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
  const runGuideSource = path.join(repoRoot, "docs", runGuideFile);
  copyFileSync(runGuideSource, path.join(siteRoot, "public", runGuideFile));
  const destination = path.join(siteRoot, "public/trajectories");
  rmSync(destination, { recursive: true, force: true });
  const rowsFile = path.resolve(siteRoot, process.env.ETHEVALS_DEMO === "1" ? "demo/rows.jsonl" : process.env.ETHEVALS_ROWS || "../results/rows.jsonl");
  const catalog = loadCatalog(path.join(siteRoot, process.env.ETHEVALS_DEMO === "1" ? "demo/catalog.json" : ".catalog/catalog.json"));
  if (existsSync(rowsFile)) {
    const rows = parseRows(readFileSync(rowsFile, "utf8"), rowsFile, catalog.evals);
    for (const row of currentRows(rows, catalog)) {
      if (!row.trajectory_url?.startsWith("/trajectories/")) continue;
      if (!/^\/trajectories\/[\w-]+\.json$/.test(row.trajectory_url) || !row.trajectory_file) {
        throw new Error(`${rowsFile}: local trajectory links require a JSON filename and trajectory_file.`);
      }
      mkdirSync(destination, { recursive: true });
      copyFileSync(path.resolve(path.dirname(rowsFile), row.trajectory_file), path.join(destination, path.basename(row.trajectory_url)));
    }
  }
  writeTaskDetails();
  const command = process.argv[2] ?? "build";
  run("pnpm", ["exec", "next", command, ...process.argv.slice(3)], siteRoot);
  if (command === "build") {
    const exportedGuide = path.join(siteRoot, "out", runGuideFile);
    if (!existsSync(exportedGuide) || !readFileSync(exportedGuide).equals(readFileSync(runGuideSource))) {
      throw new Error(`${exportedGuide}: exported guide is missing or differs from ${runGuideSource}.`);
    }
    for (const file of ["robots.txt", "data/tasks"]) {
      if (!existsSync(path.join(siteRoot, "out", file))) throw new Error(`out/${file}: missing from the export.`);
    }
    for (const page of ["index.html", "compare/index.html"]) {
      const bytes = statSync(path.join(siteRoot, "out", page)).size;
      console.log(`out/${page}: ${bytes.toLocaleString("en")} bytes (budget ${htmlBudget.toLocaleString("en")}).`);
      if (bytes >= htmlBudget) throw new Error(`out/${page}: ${bytes} bytes is over the ${htmlBudget} byte budget for link previews.`);
    }
  }
}

build();
