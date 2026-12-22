import type { Agent, EvalCell } from "../src/board";
import { harnessLabel } from "../src/labels";

export type UpliftTone = "up" | "down" | "flat";
export type KnowledgeOutcome = "uplifted" | "regressed" | "missed" | "passed" | "other";
export type KnowledgeFilter = "all" | "uplifted" | "regressed" | "failed-model-only" | "missed" | "passed";

export const harnessName = (agent: Agent) => agent.harness ? harnessLabel(agent.harness) : "Harness";

export function upliftDelta(modelOnly: number | null, withHarness: number | null): number | null {
  if (modelOnly === null || withHarness === null) return null;
  return Math.round(withHarness * 100) - Math.round(modelOnly * 100);
}

export const upliftTone = (delta: number | null): UpliftTone =>
  delta === null || delta === 0 ? "flat" : delta > 0 ? "up" : "down";

export function formatDelta(delta: number | null): string {
  if (delta === null) return "–";
  if (delta > 0) return `+${delta}pp`;
  if (delta < 0) return `−${Math.abs(delta)}pp`;
  return "0pp";
}

// Inline sub-line on Knowledge tiles: shows harness uplift over model-only, e.g. "+16pp", "−2pp", or "0pp".
export function knowledgeSubline(modelOnly: number | null, withHarness: number | null): { text: string; tone: UpliftTone } | undefined {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null) return undefined;
  return { text: formatDelta(delta), tone: upliftTone(delta) };
}

// Single combined tooltip line for Knowledge cells on / and /compare/.
export function knowledgeTooltipLines(modelOnly: number | null, withHarness: number | null): string[] {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null || modelOnly === null) return [];
  const note = delta === 0 ? "no harness uplift" : `${formatDelta(delta)} harness uplift`;
  return [`Model only: ${Math.round(modelOnly * 100)}% (${note})`];
}

// Compact top-right corner tag for Knowledge task heat-chips (shown only when harness changed the score).
export function chipDeltaBadge(modelOnly: EvalCell | undefined, withHarness: EvalCell | undefined): { text: string; tone: "up" | "down" } | undefined {
  const delta = upliftDelta(modelOnly?.score ?? null, withHarness?.score ?? null);
  if (delta === null || delta === 0) return undefined;
  return delta > 0 ? { text: `+${delta}`, tone: "up" } : { text: `−${Math.abs(delta)}`, tone: "down" };
}

export function knowledgeOutcome(modelOnly: EvalCell | undefined, withHarness: EvalCell | undefined): KnowledgeOutcome {
  const mo = modelOnly?.score ?? null, ag = withHarness?.score ?? null;
  if (mo === null || ag === null) return "other";
  const m = Math.round(mo * 100), a = Math.round(ag * 100);
  if (a > m) return "uplifted";
  if (a < m) return "regressed";
  if (m === 100 && a === 100) return "passed";
  if (m === 0 && a === 0) return "missed";
  return "other";
}

export function failedModelOnly(modelOnly: EvalCell | undefined): boolean {
  const score = modelOnly?.score ?? null;
  return score !== null && Math.round(score * 100) < 100;
}

export function matchesKnowledgeFilter(
  filter: KnowledgeFilter,
  modelOnly: EvalCell | undefined,
  withHarness: EvalCell | undefined,
): boolean {
  if (filter === "all") return true;
  if (filter === "failed-model-only") return failedModelOnly(modelOnly);
  return knowledgeOutcome(modelOnly, withHarness) === filter;
}
