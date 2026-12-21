import type { Agent, EvalCell } from "../src/board";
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

export function upliftSubline(modelOnly: number | null, withHarness: number | null): { text: string; tone: "up" | "down" | "flat" } | undefined {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null || withHarness === null) return undefined;
  const target = Math.round(withHarness * 100);
  if (delta > 0) return { text: `→ ${target}% (+${delta})`, tone: "up" };
  if (delta < 0) return { text: `→ ${target}% (−${Math.abs(delta)})`, tone: "down" };
  return { text: `= ${target}%`, tone: "flat" };
}

export function upliftTooltipLines(agent: Agent, modelOnly: number | null, withHarness: number | null): string[] {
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
