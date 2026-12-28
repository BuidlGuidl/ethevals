import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Board from "../app/board";
import Compare from "../app/compare/compare";
import { SkillsComparison } from "../app/skills/skills";
import { elapsed } from "../components/scores";
import { agentKey, buildBoard, modes, pillars, withoutSecurity, type BoardData, type PillarRow } from "../src/board";
import { loadBoard, loadSkillsBoard, loadTaskCatalog } from "../src/load";
import { boardFolder, readMatrix, readTaskDetail, skillsFolder, withTaskDetail } from "../src/payload";
import { splitSkills } from "../src/split";
import { boardStandings, overallStanding, type Standing } from "../src/standings";

function sourceBoard(expected: "demo" | "empty" | "results"): BoardData {
  if (expected === "demo") return loadBoard({ ETHEVALS_DEMO: "1" });
  if (expected === "results") return loadBoard();
  const catalog = loadTaskCatalog();
  return buildBoard(catalog.evals, [], false, catalog.n_attempts);
}

function read(path: string): unknown {
  const bytes = readFileSync(`out${decodeURIComponent(path)}`), hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  assert.ok(path.endsWith(`.${hash}.json`), `${path}: the content hashes to ${hash}, so the browser would refuse the file.`);
  return JSON.parse(bytes.toString("utf8"));
}

// Boards as readers see them. A time shows one decimal, which is all the matrix file keeps.
const seen = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, item: unknown) =>
  key === "detailPath" ? undefined : key === "total_seconds" ? elapsed(item as number | null) : item));

// The board with only the numbers of its trials. Their contents are compared file by file.
function scores({ tables, modelOnlyKnowledge, ...rest }: BoardData): unknown {
  const bare = (row: PillarRow) => ({ ...row, evals: row.evals.map(({ id, cells }) => ({ id, cells: Object.fromEntries(Object.entries(cells)
    .map(([key, cell]) => [key, { ...cell, trials: cell.trials.map((trial) => trial.trial) }])) })) });
  return seen({ ...rest, modelOnlyKnowledge: bare(modelOnlyKnowledge), tables: modes.map((mode) =>
    ({ ...tables[mode], pillars: pillars.map((pillar) => bare(tables[mode].pillars[pillar])) })) });
}

const scoreLabels = (html: string) => [...html.matchAll(/class="score-cell[^>]*aria-label="([^"]*)"/g)].map((match) => match[1]);

// The totals that the page carries, against the full board's own: Overall with and without Security, and each pillar.
function checkStandings(full: BoardData) {
  const standings = boardStandings(full), sent = ({ score, cost, tokens, subscription, scored, errors, missing, provider, model, defensive }: Standing) =>
    ({ score, cost, tokens, subscription, total: scored, errors, missing, refused: provider + model, defensive });
  for (const [index, agent] of standings.agents.entries()) {
    const key = agentKey(agent);
    for (const { tables: { agent: { summaries, visible } } } of [full, withoutSecurity(full)]) {
      const { scores: { overall }, cost, tokens, subscription, total, errors, missing, refused, defensive } = summaries[key];
      assert.deepEqual(sent(overallStanding(standings, index, visible)),
        { score: overall, cost, tokens, subscription, total, errors, missing, refused, defensive }, `${key}: Overall over ${visible.join(", ")}.`);
    }
    for (const pillar of pillars) {
      const { evals, cells } = full.tables.agent.pillars[pillar], { score, cost, tokens, total, errors, missing, refused, defensive } = cells[key];
      const subscription = evals.some((entry) => entry.cells[key].trials.some((trial) => trial.paid_by === "plan"));
      assert.deepEqual(sent(standings.pillars[pillar].models[index]),
        { score, cost, tokens, subscription, total, errors, missing, refused, defensive }, `${key}: ${pillar}.`);
    }
  }
}

// Reads one folder of exported files the way the browser does, and compares every task, model, and trial with the board
// that the results rows give. Returns the board in the folder's matrix file, which each of `pages` must preload.
function checkFolder(full: BoardData, folder: string, pages: [string, string][]): BoardData {
  const [matrix, ...others] = readdirSync(`out${folder}`).filter((name) => name !== "trials" && name !== "skills").map((name) => `${folder}/${name}`);
  assert.match(matrix, /\/matrix\.[0-9a-f]{10}\.json$/);
  assert.deepEqual(others, [], `${folder} must hold one matrix file.`);
  for (const [page, text] of pages) {
    const preload = [...text.matchAll(/<link [^>]*>/g)].map((match) => match[0]).filter((link) => link.includes(matrix));
    assert.equal(preload.length, 1, `${page} must preload its matrix file once.`);
    for (const part of [/ rel="preload"/, / as="fetch"/, / crossorigin="(anonymous)?"/i]) assert.match(preload[0], part);
  }
  const board = readMatrix(read(matrix), folder);
  assert.ok(board, "The browser must accept the matrix file.");
  assert.deepEqual(scores(board), scores(full), "The matrix file must give the same scores as the results rows.");

  const named = new Set<string>();
  let trials = 0;
  for (const mode of modes) for (const pillar of pillars) for (const [index, { id, cells }] of full.tables[mode].pillars[pillar].evals.entries()) {
    for (const [key, { trials: saved }] of Object.entries(cells)) {
      const path: string | undefined = board.tables[mode].pillars[pillar].evals[index].cells[key].detailPath;
      const baseline = mode === "agent" && pillar === "knowledge" ? full.modelOnlyKnowledge.evals[index].cells[key].trials : [];
      assert.equal(path !== undefined, saved.length + baseline.length > 0, `${id}, ${key}, ${mode}: only a model with trials has a file.`);
      if (path === undefined) continue;
      named.add(decodeURIComponent(path).split("/").at(-1)!);
      const detail = readTaskDetail(read(path));
      assert.ok(detail, `${path}: the browser must accept the file.`);
      const merged = withTaskDetail(board, { mode, id, key }, detail);
      assert.ok(merged, `${path}: the file must hold every listed trial.`);
      assert.deepEqual(seen(merged.tables[mode].pillars[pillar].evals[index].cells[key].trials), seen(saved), path);
      assert.deepEqual(seen(baseline.length ? merged.modelOnlyKnowledge.evals[index].cells[key].trials : []), seen(baseline), path);
      trials += saved.length;
    }
  }
  assert.equal(trials, full.counts.runs, "The trial files must hold every trial.");
  assert.deepEqual(readdirSync(`out${folder}/trials`).sort(), [...named].sort(), "The export must hold no trial file without a score that opens it.");

  console.log(`${matrix}: ${full.counts.evals} tasks, ${full.counts.agents} models. ${named.size} trial files: ${trials} trials.`);
  return board;
}

// Returns the board in the main matrix file.
export function checkDataFiles(expected: "demo" | "empty" | "results", html: string, comparison: string): BoardData {
  const full = sourceBoard(expected), board = checkFolder(full, boardFolder, [["/", html], ["/compare/", comparison]]);
  checkStandings(full);
  // The pages show every total before any file loads: Overall and four pillars for each model, and for Compare's first
  // three. Compare leaves out a pillar without tasks, and the demo catalog has none in Security.
  const models = full.tables.agent.agents.length;
  for (const [page, text, component, count] of [
    ["/", html, Board, models * 5], ["/compare/", comparison, Compare, Math.min(3, models) * (expected === "demo" ? 4 : 5)],
  ] as const) {
    const labels = scoreLabels(text);
    assert.equal(labels.length, count, `${page}: a score for each model and pillar.`);
    assert.deepEqual(labels, scoreLabels(renderToStaticMarkup(createElement(component, { data: full }))), `${page}: the scores and marks that the checked totals give.`);
  }
  return board;
}

// The skills page: a change for every model and score before any file loads, then every pair of trials from its files.
export function checkSkillsPage(expected: "demo" | "empty" | "results", html: string) {
  assert.ok(html.includes("<h1>Agent vs Agent + Skills</h1>") && html.includes('<meta name="robots" content="noindex"/>'));
  assert.ok(!html.includes('type="text/markdown"'), "The skills page has no Markdown version to link.");
  const source = expected === "empty" ? undefined : loadSkillsBoard(expected === "demo" ? { ETHEVALS_DEMO: "1" } : process.env);
  if (!source?.board.counts.runs) {
    assert.ok(html.includes("<h3>No skills trials yet</h3>"), "Without a pair, the skills page must say so.");
    assert.ok(!existsSync(`out${skillsFolder}`), "Without a pair, the export must hold no skills files.");
    return;
  }
  const loaded = checkFolder(source.board, skillsFolder, [["/skills/", html]]), { shell } = splitSkills(source);
  const labels = (text: string) => [...text.matchAll(/class="skills-(?:score|cell)"[^>]*aria-label="([^"]*)"/g)].map((match) => match[1]);
  const { evals, agents } = source.board.counts, changes = labels(html);
  const columns = 2 + pillars.filter((pillar) => shell.standings.pillars[pillar].tasks).length;
  assert.equal(changes.length, agents * columns, "/skills/: a change for each model on Overall, each pillar, and cost.");
  const filled = labels(renderToStaticMarkup(createElement(SkillsComparison, {
    shell, loaded: { board: loaded, state: "ready", retry: () => {} }, query: new URLSearchParams() })));
  assert.deepEqual(filled.slice(0, changes.length), changes, "/skills/: the changes that the results rows give.");
  assert.equal(filled.length - changes.length, evals * agents, "/skills/: a comparison for each task and model.");
}
