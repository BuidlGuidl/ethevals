import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { buildBoard, layers, pillars, agentKey, type BoardData, type Eval } from "./board";
import { rowSchema, type Row } from "./rows";
import { siteRoot } from "./paths";
import { taskTags } from "./areas";
import { checkKind, checkKinds } from "./scoring";

// This checks the JSON transport. The runner owns task declarations and hashes.
const catalogSchema = z.object({
  skills_hash: z.string().min(1),
  models: z.array(z.string().min(1)),
  n_attempts: z.number().int().positive(),
  tasks: z.array(z.object({
    id: z.string().min(1), hash: z.string().min(1), pillar: z.enum(pillars),
    instruction_hash: z.string().min(1), environment_hash: z.string().min(1), checks_hash: z.string().min(1),
    carried_instruction_hashes: z.array(z.string().min(1)).min(1).optional(),
    checks: z.record(z.string().refine((name) => name.trim().length > 0), z.enum(checkKinds)).optional(),
    area: z.string().trim().min(1).nullish(), layer: z.enum(layers).nullish(),
    description: z.string().min(1), instruction: z.string().min(1),
    modes: z.array(z.enum(["vanilla", "internet", "skills"])).min(1),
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
        const name = entry.id.split("/").at(-1)!.replace(/[-_]/g, " ");
        const area = entry.area ?? taskTags[entry.id]?.area, layer = entry.layer ?? taskTags[entry.id]?.layer;
        return { ...entry, ...(area && { area }), ...(layer && { layer }), title: name.charAt(0).toUpperCase() + name.slice(1) };
      }),
    };
  } catch (error) {
    throw new Error(`${filename}: cannot load task catalog: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function loadTaskCatalog(env: Record<string, string | undefined> = process.env, root = siteRoot) {
  if (env.ETHEVALS_DEMO && !["0", "1"].includes(env.ETHEVALS_DEMO)) {
    throw new Error("ETHEVALS_DEMO must be 0 or 1.");
  }
  return loadCatalog(path.resolve(root, env.ETHEVALS_DEMO === "1" ? "demo/catalog.json" : ".catalog/catalog.json"));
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
      if (row.mode !== "vanilla" && !row.agent) throw new Error("Agent rows require an agent.");
      if (row.mode === "vanilla" && row.agent !== null) throw new Error("Vanilla rows cannot have an agent.");
      const evaluation = current.get(row.task_id);
      if (evaluation && evaluation.checks_hash === row.checks_hash) {
        const untagged = Object.keys(row.checks).filter((name) => checkKind(evaluation, name) === undefined);
        if (untagged.length) throw new Error(`Missing check tags for ${row.task_id}: ${untagged.join(", ")}.`);
      }
      if ((evaluation?.instruction_hash === row.instruction_hash || evaluation?.carried_instruction_hashes?.includes(row.instruction_hash))
        && evaluation.environment_hash === row.environment_hash) {
        if (!evaluation.modes.includes(row.mode)) throw new Error("The task does not declare this mode.");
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

export function currentRows(rows: Row[], catalog: ReturnType<typeof loadCatalog>): Row[] {
  const current = new Map(catalog.evals.map((task) => [task.id, task]));
  const models = new Set(catalog.models);
  // A row on an old instruction that the task carries to its current one counts as on the current instruction.
  const carried = (row: Row) => !!current.get(row.task_id)?.carried_instruction_hashes?.includes(row.instruction_hash);
  // Trials past the job's n_attempts stay in the data but leave the board.
  const identities = new Set<string>();
  return rows.filter((row) => (current.get(row.task_id)?.instruction_hash === row.instruction_hash || carried(row))
    && current.get(row.task_id)?.environment_hash === row.environment_hash
    && models.has(row.model)
    && row.trial <= catalog.n_attempts
    && (row.mode !== "skills" || row.skills_hash === catalog.skills_hash))
    // A row on the current instruction always wins over a carried row.
    .sort((a, b) => Number(carried(a)) - Number(carried(b))
      || (b.checks_generation ?? 0) - (a.checks_generation ?? 0)
      || (b.retry ?? 0) - (a.retry ?? 0)
      || (b.regraded_at ?? b.completed_at ?? "").localeCompare(a.regraded_at ?? a.completed_at ?? ""))
    .filter((row) => {
      const key = JSON.stringify([row.task_id, current.get(row.task_id)!.instruction_hash, row.environment_hash, row.skills_hash, agentKey(row), row.mode, row.trial]);
      if (identities.has(key)) return false;
      identities.add(key);
      return true;
    });
}

export function loadBoard(env: Record<string, string | undefined> = process.env, root = siteRoot): BoardData {
  const catalog = loadTaskCatalog(env, root);
  const demo = env.ETHEVALS_DEMO === "1";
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
  const shown = currentRows(rows, catalog);
  console.log(`${filename}${exists ? "" : " (missing; empty board)"}: ${rows.length} read, ${shown.length} current, ${rows.length - shown.length} stale.`);
  return buildBoard(evaluations, shown, demo, catalog.n_attempts);
}
