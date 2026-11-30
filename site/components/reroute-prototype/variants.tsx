"use client";

// THROWAWAY PROTOTYPE. Three ways to show trials that switched to another model mid-trial, picked with
// ?variant=a|b|c. ?variant=none renders the board as it is today. A: Detour mark (an orange Shuffle icon,
// like the refusal shield). B: Byline (a teal "↳" line beside the model's name, never on a score).
// C: Echo (a lime offset outline behind the square). Fold the winner into the board and delete this folder.

import { Fragment, useEffect, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, CornerDownRight, Shuffle, SquareStack } from "lucide-react";
import { names } from "../../src/labels";
import type { EvalCell, Trial } from "../../src/board";
import { percent, TipBody } from "../scores";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { updateQuery } from "../url-state";
import { clock, otherModels, outcome, rerouteOf, shortTask, type Hit, type Reroute } from "./data";

export const variants = { a: "Detour mark", b: "Byline", c: "Echo" } as const;
export type Variant = keyof typeof variants | "none";
const order = Object.keys(variants) as (keyof typeof variants)[];
export const readVariant = (value: string | null): Variant => value === "none" ? "none" : order.find((variant) => variant === value) ?? "a";
// What a rerouted trial dot carries: a Shuffle beside it (A), a lime echo (C), or nothing (B keeps dots pure).
export type DotMark = "detour" | "echo";
export const dotMark = (variant: Variant): DotMark | undefined => variant === "a" ? "detour" : variant === "c" ? "echo" : undefined;

const noop = () => () => {};
export function VariantPicker({ variant }: { variant: Variant }) {
  // Client only: the URL holds the variant, and the server page stays free of prototype markup.
  const client = useSyncExternalStore(noop, () => true, () => false);
  const step = (by: number) => updateQuery({ variant: order[(order.indexOf(variant as keyof typeof variants) + by + order.length) % order.length] });
  useEffect(() => {
    if (variant === "none") return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey || target?.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (variant === "none" || !client) return null;
  return <div className="variant-picker" role="group" aria-label="Prototype variant">
    <button type="button" onClick={() => step(-1)} aria-label="Previous variant"><ChevronLeft size={14} /></button>
    <span aria-live="polite">Variant {variant.toUpperCase()} · {variants[variant]}</span>
    <button type="button" onClick={() => step(1)} aria-label="Next variant"><ChevronRight size={14} /></button>
  </div>;
}

// Keeps ?variant on links between the board and Compare.
export const variantParam = (query: URLSearchParams) => query.has("variant") ? `&variant=${readVariant(query.get("variant"))}` : "";

// A tooltip whose bullets take the variant's color instead of the refusal purple.
function RerouteHint({ variant, text, bullets, children }: { variant: "a" | "b" | "c"; text: string[]; bullets?: string[]; children: ReactElement }) {
  return <Tooltip disableHoverableContent><TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent className="tip max-w-[min(90vw,480px)]" data-reroute={variant}><TipBody text={text} bullets={bullets} /></TooltipContent></Tooltip>;
}

// "2 Build trials rerouted to another model." / "Both count in the score."
function rollupLines(hits: Hit[]): string[] {
  const pillarsHit = [...new Set(hits.map((hit) => hit.route.pillar))];
  const where = pillarsHit.length === 1 ? `${names[pillarsHit[0]]} ` : "";
  const count = hits.length;
  return [`${count} ${where}${count === 1 ? "trial" : "trials"} rerouted to another model.`,
    count === 1 ? "It counts in the score." : count === 2 ? "Both count in the score." : "All count in the score."];
}
const bannerText = (hits: Hit[]) => {
  const count = hits.length;
  return `${count} ${count === 1 ? "trial" : "trials"} rerouted to another model. ${count === 1 ? "It counts" : count === 2 ? "Both count" : "All count"} in the score.`;
};
const trialLabel = (hit: Hit) => `${shortTask(hit.task)} · trial ${hit.trial.trial} · ${percent(hit.trial.score.value)}`;

// ---- Variant A: Detour mark ----

export function DetourMark({ text, bullets, inline = false }: { text: string[]; bullets?: string[]; inline?: boolean }) {
  return <RerouteHint variant="a" text={text} bullets={bullets}>
    <span className={inline ? "detour-info detour-inline" : "detour-info"} role="img" aria-label={[...text, ...bullets ?? []].join(" ")} tabIndex={0}>
      <Shuffle aria-hidden="true" /></span></RerouteHint>;
}
const detourBullets = (hits: Hit[]) => hits.map((hit) => `${trialLabel(hit)} · ${hit.route.others.join(", ")}`);

// ---- Variant B: Byline ----

// The line under a Configuration label: "↳ 2 trials rerouted · Opus 4.8, Sonnet 5.5".
export function Byline({ hits }: { hits: Hit[] }) {
  if (!hits.length) return null;
  return <RerouteHint variant="b" text={rollupLines(hits)} bullets={hits.map((hit) => `${trialLabel(hit)} · ${outcome(hit.route)}${hit.route.reportBy ? "" : " · no report"}`)}>
    <span className="byline" tabIndex={0}><CornerDownRight size={11} aria-hidden="true" />{hits.length} {hits.length === 1 ? "trial" : "trials"} rerouted · {otherModels(hits).map((name, index) => <Fragment key={name}>{index ? ", " : ""}<span className="byline-name">{name}</span></Fragment>)}</span>
  </RerouteHint>;
}
// The line under the Configuration in the Trial view header.
export function TrialByline({ route }: { route: Reroute }) {
  return <span className="byline byline-static"><CornerDownRight size={11} aria-hidden="true" />{route.reportBy
    ? `report written by ${route.reportBy}` : `continued by ${route.others.join(" and ")} · no report`}</span>;
}
// Appended to a task's id line in the drawer list: "· ↳ trial 2 report by Opus 4.8".
export function TaskByline({ trials }: { trials: Trial[] }) {
  const routed = trials.flatMap((trial) => { const route = rerouteOf(trial); return route ? [{ trial, route }] : []; });
  return <>{routed.map(({ trial, route }) => <span key={trial.trial} className="task-byline"> · <CornerDownRight size={10} aria-hidden="true" />trial {trial.trial} {route.reportBy
    ? `report by ${route.reportBy}` : `continued by ${route.others.join(", ")}`}</span>)}</>;
}
// The Model column in a task drawer's trials table.
export function ModelCell({ listed, trial }: { listed: string; trial: Trial }) {
  const route = rerouteOf(trial);
  return <span className="model-cell">{listed}{route && <> <CornerDownRight size={11} aria-hidden="true" /><span>{route.others.join(", ")}</span></>}</span>;
}

// ---- Variant C: Echo ----

export function EchoGlyph({ size = 12 }: { size?: number }) {
  return <SquareStack size={size} className="echo-glyph" aria-hidden="true" />;
}
function EchoMark({ hits }: { hits: Hit[] }) {
  return <RerouteHint variant="c" text={rollupLines(hits)} bullets={detourBullets(hits)}>
    <span className="echo-inline" role="img" aria-label={rollupLines(hits).join(" ")} tabIndex={0}><EchoGlyph size={10} /></span>
  </RerouteHint>;
}

// ---- Board surfaces, by variant ----

// Extra props for a leaderboard Score tile (Overall or a pillar).
export function tileReroute(variant: Variant, hits: Hit[]): { mark?: ReactNode; echo?: boolean; extraHint?: string[] } {
  if (!hits.length) return {};
  if (variant === "a") return { mark: <DetourMark text={rollupLines(hits)} bullets={detourBullets(hits)} /> };
  if (variant === "c") return { echo: true, extraHint: rollupLines(hits) };
  return {};
}

// Extra props for a Task matrix cell. `crowded` is true when the cell already has the triangle and the shield.
export function cellReroute(variant: Variant, cell: EvalCell, crowded: boolean): { mark?: ReactNode; echo?: boolean; hint?: string; corner?: ReactNode } {
  const routed = cell.trials.flatMap((trial) => { const route = rerouteOf(trial); return route ? [{ trial, route }] : []; });
  if (!routed.length) return {};
  const lines = routed.map(({ trial, route }) => `Trial ${trial.trial} ${outcome(route)}.`);
  if (variant === "a") return crowded ? { hint: lines.join("\n") }
    : { mark: <DetourMark text={[...routed.map(({ trial, route }) => `Trial ${trial.trial} rerouted to ${route.others.join(", ")}.`), routed.length === 1 ? "It counts in the score." : "They count in the score."]} /> };
  if (variant === "b") return { hint: lines.join("\n"), corner: <RerouteHint variant="b" text={lines}>
    <span className="byline-corner" role="img" aria-label={lines.join(" ")} tabIndex={0}><CornerDownRight size={12} aria-hidden="true" /></span></RerouteHint> };
  if (variant === "c") return { echo: true, hint: routed.map(({ trial, route }) => `Trial ${trial.trial} rerouted to ${route.others.join(", ")}. It counts in the score.`).join("\n") };
  return {};
}

// The line under a Configuration label, for Byline only.
export const labelByline = (variant: Variant, hits: Hit[]): ReactNode => variant === "b" && hits.length ? <Byline hits={hits} /> : undefined;

// After a score on Compare: the Shuffle (A) or the echo glyph (C).
export function CompareMark({ variant, hits }: { variant: Variant; hits: Hit[] }) {
  if (!hits.length) return null;
  if (variant === "a") return <DetourMark text={rollupLines(hits)} bullets={detourBullets(hits)} inline />;
  if (variant === "c") return <EchoMark hits={hits} />;
  return null;
}

// Overall and Pillar drawers, where trials are rolled up out of sight. Byline puts this in the header instead.
export function RerouteBanner({ variant, hits }: { variant: Variant; hits: Hit[] }) {
  if (!hits.length) return null;
  if (variant === "a") return <p className="detour-banner"><Shuffle size={14} aria-hidden="true" />{bannerText(hits)}</p>;
  if (variant === "c") return <p className="echo-banner"><EchoGlyph size={14} />{bannerText(hits)}</p>;
  return null;
}

// After "4 of 5 passed" in a task drawer's Checks cell.
export function ChecksSuffix({ variant, trial }: { variant: Variant; trial: Trial }) {
  const route = rerouteOf(trial);
  if (!route) return null;
  if (variant === "a") return <span className="reroute-suffix" data-variant="a"> · {outcome(route)}</span>;
  if (variant === "c") return <span className="reroute-suffix" data-variant="c"> · {route.others[0]} from {clock(route.switchedAt)}</span>;
  return null;
}
