import { agentKey, pillarTaskCap, type Agent, type BoardData, type ConfigurationSummary, type EvalCell, type Pillar, type PillarRow, type Table } from "../src/board";
import { programLabel } from "../src/labels";

export type KnowledgeOutcome = "recovered" | "regressed" | "missed" | "solved" | "other";

export const harnessName = (agent: Agent) => agent.agent ? programLabel(agent.agent) : "Harness";

export function upliftDelta(modelOnly: number | null, withHarness: number | null): number | null {
  if (modelOnly === null || withHarness === null) return null;
  return Math.round(withHarness * 100) - Math.round(modelOnly * 100);
}

export function formatDelta(delta: number | null): string {
  if (delta === null) return "–";
  if (delta > 0) return `+${delta}pp`;
  if (delta < 0) return `−${Math.abs(delta)}pp`;
  return "0pp";
}

// Model-only primary sub-line (Variant B): shows where the harness lands, e.g. "→ 62% (+16)".
export function modelOnlySubline(modelOnly: number | null, withHarness: number | null): { text: string; tone: "up" | "down" | "flat" } | undefined {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null || withHarness === null) return undefined;
  const target = Math.round(withHarness * 100);
  if (delta > 0) return { text: `→ ${target}% (+${delta})`, tone: "up" };
  if (delta < 0) return { text: `→ ${target}% (−${Math.abs(delta)})`, tone: "down" };
  return { text: `= ${target}%`, tone: "flat" };
}

// Agent-first sub-line (Variant A): shows the positive harness gain over model-only, e.g. "+16pp" (or "−2pp", "0pp").
export function agentFirstSubline(modelOnly: number | null, withHarness: number | null): { text: string; tone: "up" | "down" | "flat" } | undefined {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null || modelOnly === null) return undefined;
  if (delta > 0) return { text: `+${delta}pp`, tone: "up" };
  if (delta < 0) return { text: `−${Math.abs(delta)}pp`, tone: "down" };
  return { text: "0pp", tone: "flat" };
}

export function upliftTooltipLines(agent: Agent, modelOnly: number | null, withHarness: number | null, agentPrimary = false): string[] {
  if (agentPrimary) {
    if (withHarness === null) return [];
    const lines = [`With ${harnessName(agent)} — counts in Overall.`];
    if (modelOnly !== null) {
      const delta = upliftDelta(modelOnly, withHarness)!;
      const gain = delta > 0 ? `+${delta}pp harness uplift` : delta < 0 ? `−${Math.abs(delta)}pp vs model-only` : "same as model-only";
      lines.push(`Model only (no harness, no tools, no web): ${Math.round(modelOnly * 100)}% (${gain})`);
    }
    return lines;
  }
  if (modelOnly === null) return [];
  const lines = ["Model only — no harness, no tools, no web."];
  if (withHarness !== null) {
    const delta = upliftDelta(modelOnly, withHarness)!;
    const change = delta > 0 ? `+${delta}pp` : delta < 0 ? `−${Math.abs(delta)}pp` : "no change";
    lines.push(`With ${harnessName(agent)}: ${Math.round(withHarness * 100)}% (${change})`);
  }
  return lines;
}

export function knowledgeOutcome(modelOnly: EvalCell | undefined, withHarness: EvalCell | undefined): KnowledgeOutcome {
  const mo = modelOnly?.score ?? null, ag = withHarness?.score ?? null;
  if (mo === null || ag === null) return "other";
  const m = Math.round(mo * 100), a = Math.round(ag * 100);
  if (a > m) return "recovered";
  if (a < m) return "regressed";
  if (m === 100 && a === 100) return "solved";
  return "missed";
}

function knownTotal(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

function weightedOverall(parts: { score: number | null; tasks: number }[]): number | null {
  const scored = parts.filter((part): part is { score: number; tasks: number } => part.score !== null);
  const weight = scored.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap), 0);
  return weight ? scored.reduce((sum, part) => sum + Math.min(part.tasks, pillarTaskCap) * part.score, 0) / weight : null;
}

const pillarTasks = (row: PillarRow, key: string) => row.evals.filter((entry) => entry.cells[key].state !== "na").length;

// Prototype helper: produces an Agent-first view of BoardData where Knowledge uses each model's harness runs,
// Overall weights all 4 Agent pillars under ADR 0035, and Knowledge sits first (Knowledge | Build | Act | Security).
export function withAgentKnowledge(data: BoardData): BoardData {
  const base = data.tables.agent;
  const visible: Pillar[] = [
    ...(base.visible.includes("knowledge") ? ["knowledge" as const] : []),
    ...base.visible.filter((pillar) => pillar !== "knowledge"),
  ];
  const pillars = { ...base.pillars, knowledge: data.agentKnowledge };
  const summaries: Record<string, ConfigurationSummary> = {};
  for (const agent of base.agents) {
    const key = agentKey(agent);
    const cells = visible.map((pillar) => pillars[pillar].cells[key]);
    const trials = visible.flatMap((pillar) => pillars[pillar].evals.flatMap((entry) => entry.cells[key].trials));
    const overall = weightedOverall(visible.map((pillar) => ({ score: pillars[pillar].cells[key].score, tasks: pillarTasks(pillars[pillar], key) })));
    const scores: ConfigurationSummary["scores"] = { overall, build: null, act: null, security: null, knowledge: null };
    for (const pillar of visible) scores[pillar] = pillars[pillar].cells[key].score;
    summaries[key] = {
      ...base.summaries[key],
      scores,
      refused: cells.reduce((sum, c) => sum + c.refused, 0),
      defensive: cells.reduce((sum, c) => sum + c.defensive, 0),
      passed: cells.reduce((sum, c) => sum + c.passed, 0),
      total: cells.reduce((sum, c) => sum + c.total, 0),
      errors: cells.reduce((sum, c) => sum + c.errors, 0),
      missing: cells.reduce((sum, c) => sum + c.missing, 0),
      cost: knownTotal(cells.map((c) => c.cost)),
      tokens: knownTotal(cells.map((c) => c.tokens)),
      subscription: trials.some((trial) => trial.paid_by === "plan"),
    };
  }
  const table: Table = { ...base, visible, pillars, summaries };
  return { ...data, tables: { ...data.tables, agent: table } };
}
