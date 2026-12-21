import type { Agent, EvalCell } from "../src/board";
import { programLabel } from "../src/labels";

export type KnowledgeOutcome = "uplifted" | "regressed" | "missed" | "passed" | "other";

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

// Inline sub-line on Knowledge tiles: shows harness uplift over model-only, e.g. "+16pp", "−2pp", or "0pp".
export function knowledgeSubline(modelOnly: number | null, withHarness: number | null): { text: string; tone: "up" | "down" | "flat" } | undefined {
  const delta = upliftDelta(modelOnly, withHarness);
  if (delta === null || modelOnly === null) return undefined;
  if (delta > 0) return { text: `+${delta}pp`, tone: "up" };
  if (delta < 0) return { text: `−${Math.abs(delta)}pp`, tone: "down" };
  return { text: "0pp", tone: "flat" };
}

// Single combined tooltip line for Knowledge cells on / and /compare/.
export function knowledgeTooltipLines(modelOnly: number | null, withHarness: number | null): string[] {
  if (modelOnly === null || withHarness === null) return [];
  const delta = upliftDelta(modelOnly, withHarness)!;
  const note = delta > 0 ? `+${delta}pp harness uplift`
    : delta < 0 ? `−${Math.abs(delta)}pp harness uplift`
    : "no harness uplift";
  return [`Model-only score: ${Math.round(modelOnly * 100)}% (${note})`];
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
  return "missed";
}
