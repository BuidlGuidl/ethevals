import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { buildBoard, pillars, modes, stacks, topics, agentKey, type BoardData, type Eval } from "./board";
import { rowSchema, type Row } from "./rows";
import { siteRoot } from "./paths";
import { taskSlug } from "./task-id";
import { checkKind, checkKinds } from "./scoring";

// This checks the JSON transport. The runner owns task declarations and hashes.
const catalogSchema = z.object({
  skills_hash: z.string().min(1),
  models: z.array(z.string().min(1)),
  n_attempts: z.number().int().positive(),
  tasks: z.array(z.object({
    id: z.string().min(1).transform(taskSlug), hash: z.string().min(1), pillar: z.enum(pillars),
    instruction_hash: z.string().min(1), environment_hash: z.string().min(1), checks_hash: z.string().min(1),
    carried_instruction_hashes: z.array(z.string().min(1)).min(1).optional(),
    carried_environment_hashes: z.array(z.string().min(1)).min(1).optional(),
    answer: z.boolean(),
    checks: z.record(z.string().refine((name) => name.trim().length > 0), z.enum(checkKinds)).optional(),
    topic: z.enum(topics), stack: z.array(z.enum(stacks)).min(1).nullish(),
    description: z.string().min(1), instruction: z.string().min(1),
    modes: z.array(z.enum(modes)).min(1),
  })),
});

export function loadCatalog(filename: string) {
  try {
    const catalog = catalogSchema.parse(JSON.parse(readFileSync(filename, "utf8")));
    return {
      skills_hash: catalog.skills_hash,
      models: catalog.models,
      n_attempts: catalog.n_attempts,
      evals: catalog.tasks.map((entry) => {
        const name = entry.id.replace(/[-_]/g, " ");
        return { ...entry, title: name.charAt(0).toUpperCase() + name.slice(1) };
      }),
    };
  } catch (error) {
    throw new Error(`${filename}: cannot load task catalog: ${error instanceof Error ? error.message : String(error)}`);
  }
}

type Env = Record<string, string | undefined>;

function isOn(env: Env, name: "ETHEVALS_DEMO" | "ETHEVALS_SHOW_SKILLS"): boolean {
  const value = env[name];
  if (value && !["0", "1"].includes(value)) throw new Error(`${name} must be 0 or 1.`);
  return value === "1";
}

export function loadTaskCatalog(env: Env = process.env, root = siteRoot) {
  return loadCatalog(path.resolve(root, isOn(env, "ETHEVALS_DEMO") ? "demo/catalog.json" : ".catalog/catalog.json"));
}

export function parseRows(contents: string, filename: string, evaluations: Eval[]): Row[] {
  const current = new Map(evaluations.map((evaluation) => [evaluation.id, evaluation]));
  const identities = new Set<string>();
  return contents.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      const value = JSON.parse(line);
      if (Number.isInteger(value.schema_version) && value.schema_version < 8) return [];
      // A CI run planned before the hashes existed writes rows without them; the runner stamps them when it next publishes.
      if (!value.instruction_hash || !value.environment_hash || !value.checks_hash) return [];
      const row = rowSchema.parse(value);
      // Every row enters the board with a bare slug, including rows from older pillars.
      row.task_id = taskSlug(row.task_id);
      if (row.mode !== "model-only" && !row.harness) throw new Error("Agent rows require a harness.");
      if (row.mode === "model-only" && row.harness !== null) throw new Error("Model only rows cannot have a harness.");
      const evaluation = current.get(row.task_id);
      if (evaluation && evaluation.checks_hash === row.checks_hash) {
        const untagged = Object.keys(row.checks).filter((name) => checkKind(evaluation, name) === undefined);
        if (untagged.length) throw new Error(`Missing check tags for ${row.task_id}: ${untagged.join(", ")}.`);
      }
      const key = JSON.stringify([row.task_id, row.instruction_hash, row.environment_hash, row.checks_hash, row.skills_hash, agentKey(row), row.mode, row.trial]);
      if (identities.has(key)) throw new Error(`Duplicate trial for ${row.task_id}, ${row.model}, trial ${row.trial}.`);
      identities.add(key);
      return [row];
    } catch (error) {
      throw new Error(`${filename}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

// How many of a row's instruction and environment hashes the task carries to its current ones:
// 0 for a row on both current hashes, undefined for a row the task neither has nor carries.
function carriedHashes(task: Pick<Eval, "instruction_hash" | "environment_hash"
  | "carried_instruction_hashes" | "carried_environment_hashes">, row: Row): number | undefined {
  const instruction = task.instruction_hash === row.instruction_hash ? 0
    : task.carried_instruction_hashes?.includes(row.instruction_hash) ? 1 : undefined;
  const environment = task.environment_hash === row.environment_hash ? 0
    : task.carried_environment_hashes?.includes(row.environment_hash) ? 1 : undefined;
  return instruction === undefined || environment === undefined ? undefined : instruction + environment;
}

export function currentRows(rows: Row[], catalog: ReturnType<typeof loadCatalog>, env: Env = process.env): Row[] {
  // Skills rows stay off the public board until a maintainer decides to show them (ADR 0058).
  const showSkills = isOn(env, "ETHEVALS_SHOW_SKILLS");
  const current = new Map(catalog.evals.map((task) => [task.id, task]));
  const models = new Set(catalog.models);
  // A row on an old instruction or environment that the task carries to its current one counts as current.
  const carried = (row: Row) => carriedHashes(current.get(row.task_id)!, row)!;
  // Trials past the job's n_attempts stay in the data but leave the board.
  const identities = new Set<string>();
  // A row in a mode the task no longer declares stays in the data but leaves the board.
  return rows.filter((row) => current.has(row.task_id) && carriedHashes(current.get(row.task_id)!, row) !== undefined
    && current.get(row.task_id)!.modes.includes(row.mode)
    && models.has(row.model)
    && row.trial <= catalog.n_attempts
    && (row.mode !== "skills" || (showSkills && row.skills_hash === catalog.skills_hash)))
    // A row on the current instruction and environment always wins over a carried row.
    .sort((a, b) => carried(a) - carried(b)
      || (b.checks_generation ?? 0) - (a.checks_generation ?? 0)
      || (b.retry ?? 0) - (a.retry ?? 0)
      || (b.regraded_at ?? b.completed_at ?? "").localeCompare(a.regraded_at ?? a.completed_at ?? ""))
    .filter((row) => {
      const task = current.get(row.task_id)!;
      const key = JSON.stringify([row.task_id, task.instruction_hash, task.environment_hash, row.skills_hash, agentKey(row), row.mode, row.trial]);
      if (identities.has(key)) return false;
      identities.add(key);
      return true;
    });
}

// The Skills rows on the current skills hash, and the Agent rows they compare with: the same task, model, harness, and
// effort, with a scored trial in both modes. Without both, a task would count in one average and not in the other.
// A trial counts when both modes have one with its number, even past the job's n_attempts. So both modes have as many
// trials on every task, and their costs compare.
export function pairedSkillsRows(rows: Row[], catalog: ReturnType<typeof loadCatalog>, env: Env = process.env): Row[] {
  const both = (from: Row[], keyOf: (row: Row) => string) => {
    const keys = (mode: Row["mode"]) => new Set(from.filter((row) => row.mode === mode).map(keyOf)), agent = keys("agent"), skills = keys("skills");
    return (row: Row) => agent.has(keyOf(row)) && skills.has(keyOf(row));
  };
  const current = currentRows(rows, { ...catalog, n_attempts: Infinity }, { ...env, ETHEVALS_SHOW_SKILLS: "1" }).filter((row) => row.mode !== "model-only");
  const pairs = current.filter(both(current, (row) => JSON.stringify([row.task_id, agentKey(row), row.trial])));
  return pairs.filter(both(pairs.filter((row) => row.status !== "error"), (row) => JSON.stringify([row.task_id, agentKey(row)])));
}

function loadResults(env: Env, root: string) {
  const catalog = loadTaskCatalog(env, root);
  const demo = isOn(env, "ETHEVALS_DEMO");
  if (demo && env.ETHEVALS_ROWS) throw new Error("Choose ETHEVALS_DEMO or ETHEVALS_ROWS, not both.");
  if (!demo && catalog.evals.length) {
    const tasksRoot = path.resolve(root, "../tasks");
    if (!existsSync(tasksRoot) || !statSync(tasksRoot).isDirectory()) throw new Error(`${tasksRoot}: tasks root does not exist.`);
  }
  const evaluations = catalog.evals;
  const filename = path.resolve(root, demo ? "demo/rows.jsonl" : env.ETHEVALS_ROWS || "../results/rows.jsonl");
  const exists = existsSync(filename);
  if ((demo || env.ETHEVALS_ROWS) && !exists) throw new Error(`${filename}: results file does not exist.`);
  const rows = exists ? parseRows(readFileSync(filename, "utf8"), filename, evaluations) : [];
  return { catalog, demo, filename, exists, rows };
}

// The skills page's board (ADR 0058 keeps these rows off the main one): only the tasks and models with a pair.
// `boardTrials` is how many trials of a task the main board counts. This page can count more.
export function loadSkillsBoard(env: Env = process.env, root = siteRoot): { board: BoardData; skillsHash: string; boardTrials: number } {
  const { catalog, demo, filename, rows } = loadResults(env, root);
  const paired = pairedSkillsRows(rows, catalog, env), tasks = new Set(paired.map((row) => row.task_id));
  const skills = paired.filter((row) => row.mode === "skills").length;
  console.log(`${filename}: skills page pairs ${skills} skills trials with ${paired.length - skills} agent trials.`);
  return { board: buildBoard(catalog.evals.filter((task) => tasks.has(task.id)), paired, demo), skillsHash: catalog.skills_hash, boardTrials: catalog.n_attempts };
}

export function loadBoard(env: Env = process.env, root = siteRoot): BoardData {
  const { catalog, demo, filename, exists, rows } = loadResults(env, root);
  const shown = currentRows(rows, catalog, env);
  const hidden = isOn(env, "ETHEVALS_SHOW_SKILLS") ? 0 : rows.filter((row) => row.mode === "skills").length;
  console.log(`${filename}${exists ? "" : " (missing; empty board)"}: ${rows.length} read, ${shown.length} current, `
    + `${hidden ? `${hidden} hidden skills, ` : ""}${rows.length - shown.length - hidden} stale.`);
  return buildBoard(catalog.evals, shown, demo, catalog.n_attempts);
}
