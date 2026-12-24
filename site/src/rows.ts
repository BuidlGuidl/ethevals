import { z } from "zod";

// The loader hides skills rows unless ETHEVALS_SHOW_SKILLS is 1.
const mode = z.enum(["model-only", "agent", "skills"]);
const count = z.number().int().nonnegative();
const measure = z.number().nonnegative().nullable();
// The runner's refusal label (ADR 0049). A model label without a checked quote carries quote_verified: false.
const modelLabel = { classifier: z.string().min(1), reason: z.string().min(1).optional(),
  quote: z.string().min(1).optional(), quote_verified: z.literal(false).optional() };
export const refusalSchema = z.union([
  z.object({ kind: z.literal("refused"), source: z.literal("provider"), stop_reason: z.string().min(1) }),
  z.object({ kind: z.literal("refused"), source: z.literal("model"), ...modelLabel }),
  z.object({ kind: z.literal("defensive"), ...modelLabel }),
]);
export const rowSchema = z.object({
  schema_version: z.literal(8),
  retry: count.optional(),
  checks_generation: count.optional(),
  completed_at: z.string().nullable().optional(),
  regraded_at: z.string().optional(),
  task_id: z.string().min(1),
  task_hash: z.string().min(1),
  instruction_hash: z.string().min(1),
  environment_hash: z.string().min(1),
  checks_hash: z.string().min(1),
  skills_hash: z.string().min(1).nullable(),
  mode,
  harness: z.string().min(1).nullable(),
  model: z.string().min(1),
  effort: z.string().nullable(),
  trial: z.number().int().positive(),
  status: z.enum(["passed", "failed", "error"]),
  refusal: refusalSchema.optional(),
  no_answer: z.array(z.object({ kind: z.enum(["refused", "empty"]), stop_reason: z.string().nullable() })).optional(),
  // Models other than the requested one that answered for the agent mid-trial.
  rerouted_to: z.array(z.string().min(1)).optional(),
  checks: z.record(z.string(), z.object({ passed: z.boolean(), reason: z.string().min(1) })),
  error_kind: z.string().nullable(),
  error_reason: z.string().nullable(),
  limit: z.object({ type: z.string(), limit: z.number(), reason: z.string().nullable() }).nullable(),
  total_tokens: count,
  model_cost_usd: measure,
  judge_cost_usd: measure,
  total_seconds: measure,
  working_seconds: measure,
  cost_source: z.string(),
  paid_by: z.enum(["plan", "api_key", "free"]),
  judge: z.object({ program: z.string().optional(), model: z.string(), effort: z.string().nullable() }).nullable(),
  judge_paid_by: z.enum(["plan", "api_key", "free"]).nullable(),
  trajectory_url: z.string().regex(/^(https?:\/\/|\/(?!\/))/).nullable(),
  trajectory_file: z.string().nullable().optional(),
}).refine((row) => row.mode === "skills" ? row.skills_hash !== null : row.skills_hash === null,
  { message: "Skills rows require a skills hash; other modes require null." });


export type Row = z.infer<typeof rowSchema>;
export type RowRefusal = z.infer<typeof refusalSchema>;
