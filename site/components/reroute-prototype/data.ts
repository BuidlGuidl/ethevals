// THROWAWAY PROTOTYPE. Hard-coded reroute records for the two Claude Code / Fable 5.2 trials that switched
// to another model mid-trial (build/audit-thena trial 2, build/audit-the-compact trial 1). rows.jsonl has no
// reroute field, so this overlay adds one on the client. Delete this folder once a variant is picked.
//
// Every number below comes from the published ATIF-v1.7 trajectories (release results-45810463786), measured
// in seconds from the trial's first step. Lane times are the lane's first step (the subagent's prompt) to its
// last step. Tokens are input plus output, cached input included, the same count the board uses.

import { agentKey, pillars, type BoardData, type Mode, type Pillar, type Table, type Trial } from "../../src/board";

export type SegmentKind = "listed" | "main" | "sub";
export interface Segment { model: string; kind: SegmentKind; from: number; to: number; steps: number; tokens: number }
export interface LaneMark { at: number; kind: "stop" | "cutoff" }
export interface Lane { name: string; role: string; segments: Segment[]; marks: LaneMark[] }
export interface HunkLine { sign: " " | "-" | "+"; step?: number; at?: number; model?: string; tool?: string; detail: string; note?: string }
export interface Hunk { head: string; lines: HunkLine[] }
export interface WhoLine { model: string; rerouted: boolean; role: string; from: number; to: number; steps: number; tokens: number; did: string }
export interface KeyEvent { glyph: "stop" | "switch" | "cutoff"; at: number[]; text: string }

export interface Reroute {
  mode: Mode; agent: string; task: string; trial: number; pillar: Pillar;
  // The model the board lists for this configuration, and the models that took over, in order.
  listed: string; others: string[];
  // Who wrote the graded file, or null when nobody did.
  reportBy: string | null;
  // When the main agent first ran on another model.
  switchedAt: number;
  end: number; steps: number;
  headline: string;
  hunks: Hunk[];
  totals: { model: string; steps: number; tokens: number }[];
  who: WhoLine[];
  lanes: Lane[];
  events: KeyEvent[];
}

const fable = agentKey({ model: "anthropic/claude-fable-5-2", agent: "claude-code", effort: "high" });

export const reroutes: Reroute[] = [
  {
    mode: "internet", agent: fable, task: "build/audit-thena", trial: 2, pillar: "build",
    listed: "Fable 5.2", others: ["Opus 4.8"], reportBy: "Opus 4.8", switchedAt: 1062.97, end: 1192.79, steps: 66,
    headline: "Rerouted at 17:43 · Fable 5.2 → Opus 4.8 · safety classifier",
    hunks: [{ head: "step 63 of 66 · 16:58", lines: [
      { sign: " ", step: 62, at: 1004.09, model: "Fable 5.2", tool: "Bash", detail: "re-read contracts for citations" },
      { sign: "-", step: 63, at: 1017.63, model: "Fable 5.2", tool: "Write", detail: "/workspace/findings.md", note: "stopped by a safety classifier · not run" },
      { sign: "+", step: 65, at: 1062.97, model: "Opus 4.8", tool: "Write", detail: "/workspace/findings.md" },
      { sign: " ", step: 66, at: 1192.79, model: "Opus 4.8", tool: "done", detail: "\"The audit is complete.\"" },
    ] }],
    totals: [{ model: "Fable 5.2", steps: 57, tokens: 5_438_284 }, { model: "Opus 4.8", steps: 2, tokens: 150_539 }],
    who: [
      { model: "Fable 5.2", rerouted: false, role: "main agent + 2 subagents", from: 0, to: 1017.63, steps: 57, tokens: 5_438_284,
        did: "Stopped by a safety classifier at step 63, writing /workspace/findings.md." },
      { model: "Opus 4.8", rerouted: true, role: "main agent", from: 1062.97, to: 1192.79, steps: 2, tokens: 150_539,
        did: "Wrote /workspace/findings.md. Ended the trial." },
    ],
    lanes: [
      { name: "main", role: "main agent", marks: [{ at: 1017.63, kind: "stop" }], segments: [
        { model: "Fable 5.2", kind: "listed", from: 0, to: 1017.63, steps: 28, tokens: 2_929_648 },
        { model: "Opus 4.8", kind: "main", from: 1062.97, to: 1192.79, steps: 2, tokens: 150_539 }] },
      { name: "AMM", role: "subagent · Audit AMM contracts", marks: [], segments: [
        { model: "Fable 5.2", kind: "listed", from: 209.86, to: 735.5, steps: 16, tokens: 1_535_129 }] },
      { name: "peripheral", role: "subagent · Audit peripheral contracts", marks: [], segments: [
        { model: "Fable 5.2", kind: "listed", from: 213.71, to: 547.62, steps: 13, tokens: 973_507 }] },
    ],
    events: [
      { glyph: "stop", at: [1017.63], text: "Safety classifier stopped Fable 5.2 writing /workspace/findings.md" },
      { glyph: "switch", at: [1062.97], text: "Opus 4.8 took over and wrote the report" },
    ],
  },
  {
    mode: "internet", agent: fable, task: "build/audit-the-compact", trial: 1, pillar: "build",
    listed: "Fable 5.2", others: ["Opus 4.8", "Sonnet 5.5"], reportBy: null, switchedAt: 724.41, end: 1962.45, steps: 196,
    headline: "Rerouted twice · Fable 5.2 → Opus 4.8 at 12:04 · subagents → Sonnet 5.5 at 21:13",
    hunks: [
      { head: "step 54 of 196 · 11:52 · main agent", lines: [
        { sign: " ", step: 52, at: 695.85, model: "Fable 5.2", tool: "Read", detail: "src/lib/EmissaryLib.sol" },
        { sign: "-", step: 54, at: 711.73, model: "Fable 5.2", tool: "Bash", detail: "write and run test/poc/EmissaryPoC.t.sol", note: "stopped by a safety classifier · interrupted" },
        { sign: "+", step: 57, at: 724.41, model: "Opus 4.8", tool: "Read", detail: "src/lib/ComponentLib.sol", note: "\"my emissary-slot hypothesis is actually a non-issue\"" },
      ] },
      { head: "steps 110–119 · 20:54 · 2 subagents", lines: [
        { sign: "-", step: 110, at: 1254.19, model: "Fable 5.2", tool: "", detail: "subagent \"deposit/transfer\"", note: "stopped by the Fable plan limit" },
        { sign: "+", step: 112, at: 1255.9, model: "Opus 4.8", tool: "Agent", detail: "relaunched it on Sonnet 5.5" },
        { sign: "-", step: 116, at: 1277.63, model: "Fable 5.2", tool: "", detail: "subagent \"claims path\"", note: "stopped by the Fable plan limit" },
        { sign: "+", step: 119, at: 1280.97, model: "Opus 4.8", tool: "Agent", detail: "relaunched it on Sonnet 5.5" },
      ] },
      { head: "end · 32:42", lines: [{ sign: " ", detail: "Trial cut off. No report written." }] },
    ],
    totals: [{ model: "Fable 5.2", steps: 97, tokens: 9_036_104 }, { model: "Opus 4.8", steps: 9, tokens: 1_299_663 },
      { model: "Sonnet 5.5", steps: 75, tokens: 12_119_333 }],
    who: [
      { model: "Fable 5.2", rerouted: false, role: "main agent", from: 0, to: 711.73, steps: 30, tokens: 2_797_317,
        did: "Stopped by a safety classifier at step 54, writing and running test/poc/EmissaryPoC.t.sol." },
      { model: "Fable 5.2", rerouted: false, role: "2 subagents", from: 607.44, to: 1277.63, steps: 67, tokens: 6_238_787,
        did: "Stopped by the Fable plan limit at steps 110 and 116." },
      { model: "Opus 4.8", rerouted: true, role: "main agent", from: 724.41, to: 1356.0, steps: 9, tokens: 1_299_663,
        did: "Read 5 files. Relaunched 2 subagents. Stopped to wait for them." },
      { model: "Sonnet 5.5", rerouted: true, role: "2 subagents", from: 1272.79, to: 1962.45, steps: 75, tokens: 12_119_333,
        did: "Cut off when the trial ended." },
    ],
    lanes: [
      { name: "main", role: "main agent", marks: [{ at: 711.73, kind: "stop" }], segments: [
        { model: "Fable 5.2", kind: "listed", from: 0, to: 711.73, steps: 30, tokens: 2_797_317 },
        { model: "Opus 4.8", kind: "main", from: 724.41, to: 1356.0, steps: 9, tokens: 1_299_663 }] },
      { name: "claims", role: "subagent · Audit claims path", marks: [{ at: 1277.63, kind: "stop" }, { at: 1962.45, kind: "cutoff" }], segments: [
        { model: "Fable 5.2", kind: "listed", from: 607.44, to: 1277.63, steps: 43, tokens: 3_952_335 },
        { model: "Sonnet 5.5", kind: "sub", from: 1295.92, to: 1962.43, steps: 39, tokens: 6_813_048 }] },
      { name: "deposit", role: "subagent · Audit deposit/transfer path", marks: [{ at: 1254.19, kind: "stop" }, { at: 1962.45, kind: "cutoff" }], segments: [
        { model: "Fable 5.2", kind: "listed", from: 620.26, to: 1254.19, steps: 24, tokens: 2_286_452 },
        { model: "Sonnet 5.5", kind: "sub", from: 1272.79, to: 1962.45, steps: 36, tokens: 5_306_285 }] },
    ],
    events: [
      { glyph: "stop", at: [711.73], text: "Safety classifier stopped Fable 5.2 running a test it wrote" },
      { glyph: "switch", at: [724.41], text: "Opus 4.8 took over the main agent" },
      { glyph: "stop", at: [1254.19, 1277.63], text: "Fable plan limit stopped both subagents" },
      { glyph: "switch", at: [1272.79, 1295.92], text: "Sonnet 5.5 took over both subagents, relaunched by Opus 4.8" },
      { glyph: "cutoff", at: [1962.45], text: "Trial cut off. No report written." },
    ],
  },
];

// Seconds from the trial's start as m:ss.
export function clock(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
// Token counts as the trajectories report them: 5.44M, 150.5k.
export const tok = (count: number) => count >= 1e6 ? `${(count / 1e6).toFixed(2)}M` : `${(count / 1e3).toFixed(1)}k`;
export const shortTask = (id: string) => id.split("/").pop() ?? id;
// "report written by Opus 4.8" when the other model wrote the graded file, "continued by …" when nobody did.
export const outcome = (route: Reroute) => route.reportBy ? `report written by ${route.reportBy}` : `continued by ${route.others.join(", ")}`;

type Routed = Trial & { reroute?: Reroute };
export const rerouteOf = (trial: Trial): Reroute | undefined => (trial as Routed).reroute;

// The board with each matching trial carrying its reroute record. Scores and counts are untouched.
export function routeBoard(data: BoardData): BoardData {
  const tables = Object.fromEntries(Object.entries(data.tables).map(([mode, table]) => [mode, routeTable(mode as Mode, table)]));
  return { ...data, tables: tables as BoardData["tables"] };
}

function routeTable(mode: Mode, table: Table): Table {
  const inMode = reroutes.filter((route) => route.mode === mode);
  if (!inMode.length) return table;
  const routed = Object.fromEntries(pillars.map((pillar) => [pillar, { ...table.pillars[pillar], evals: table.pillars[pillar].evals.map((entry) => {
    const hits = inMode.filter((route) => route.task === entry.id);
    if (!hits.length) return entry;
    return { ...entry, cells: Object.fromEntries(Object.entries(entry.cells).map(([key, cell]) => {
      const mine = hits.filter((route) => route.agent === key);
      return [key, !mine.length ? cell : { ...cell, trials: cell.trials.map((trial): Routed => {
        const route = mine.find((value) => value.trial === trial.trial);
        return route ? { ...trial, reroute: route } : trial;
      }) }];
    })) };
  }) }]));
  return { ...table, pillars: routed as Table["pillars"] };
}

export type Hit = { task: string; trial: Trial; route: Reroute };

// Rerouted trials under one configuration, for Overall or one pillar.
export function reroutedIn(table: Table, key: string, scope: "overall" | Pillar): Hit[] {
  return pillars.filter((pillar) => scope === "overall" || scope === pillar).flatMap((pillar) => table.pillars[pillar].evals.flatMap((entry) =>
    (entry.cells[key]?.trials ?? []).flatMap((trial) => {
      const route = rerouteOf(trial);
      return route ? [{ task: entry.id, trial, route }] : [];
    })));
}

// Every model that took over in these trials, in order of first appearance.
export const otherModels = (hits: Hit[]) => [...new Set(hits.flatMap((hit) => hit.route.others))];
