"use client";
import type { CSSProperties } from "react";
import { AlertTriangle, Info, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger, useTapTooltip } from "./ui/tooltip";
import { sentences } from "../src/refusals";
import { pillarTaskCap } from "../src/board";
export const percent = (score: number | null) => score === null ? "–" : `${Math.round(score * 100)}%`;
// Every cost on the site: whole dollars from $10, cents from $1, two significant digits below.
const usd = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat("en", { style: "currency", currency: "USD", ...options });
const dollars = usd({ maximumFractionDigits: 0 }), cents = usd({ minimumFractionDigits: 2 }),
  small = usd({ minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const money = (value: number | null) => value === null ? "–" : value === 0 ? "$0"
  : value >= 9.995 ? dollars.format(value) : value >= 0.995 ? cents.format(value) : small.format(Number(value.toPrecision(2)));
const tokenFormat = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const tokens = (value: number | null) => value === null ? "–" : tokenFormat.format(value);
export const elapsed = (seconds: number | null) => seconds === null ? "–" : `${seconds.toFixed(1)}s`;
// What the trials under a label spent, as "$61 · 81.9M tok". An unknown cost reads as "–" and keeps known tokens,
// "– · 22.8K tok". With neither known, it is one "–". A single trial's label adds its time, "$0.44 · 1.6M tok · 369.6s", unless that is unknown.
// Each part keeps its number and unit together, so a narrow line breaks before a dot.
export function Spend({ cost, tokens: count, seconds, note }: { cost: number | null; tokens: number | null; seconds?: number | null; note?: string }) {
  const time = seconds == null ? null : <> <span className="spend-time">· {elapsed(seconds)}</span></>;
  const hint = cost === null ? undefined : note;
  const amount = <span className={hint ? "spend-cost has-hint" : "spend-cost"} tabIndex={hint ? 0 : undefined}>{money(cost)}</span>;
  return <>{hint ? <Hint text={hint}>{amount}</Hint> : amount}{count !== null && <> <span className="spend-tokens">· {tokens(count)} tok</span></>}{time}</>;
}
export const pp = (value: number | null) => value === null ? "–" : `${Math.round(value) > 0 ? "+" : ""}${Math.round(value)}pp`;
// Tile color and tooltip compare a score with the best score among its peers: a leaderboard column or a task row.
// Both use rounded percentages, so two tiles showing the same number look the same.
export type Peers = { top: number | null; tied: boolean };
const whole = (score: number) => Math.round(score * 100);
export function peers(scores: (number | null)[]): Peers {
  const rounded = scores.filter((score) => score !== null).map(whole);
  const top = rounded.length ? Math.max(...rounded) : null;
  return { top, tied: top !== null && rounded.filter((value) => value === top).length > 1 };
}
export type Tone = "leader" | "trail" | "far" | "zero";
export function tile(score: number | null, { top }: Peers): { "data-empty": boolean; "data-tone"?: Tone; style?: CSSProperties } {
  if (score === null || top === null) return { "data-empty": true };
  const value = whole(score), gap = top - value;
  if (value === 0) return { "data-empty": false, "data-tone": "zero" };
  if (gap === 0) return { "data-empty": false, "data-tone": "leader" };
  const fade = 1 - Math.exp(-gap / 28);
  return { "data-empty": false, "data-tone": gap > 50 ? "far" : "trail", style: { "--heat": `${((1 - fade) * 100).toFixed(1)}%` } as CSSProperties };
}
export function standing(score: number, { top, tied }: Peers, best: string): string {
  if (!top) return "No model scored";
  const gap = top - whole(score);
  if (gap === 0) return tied ? "Tied for best" : best;
  return `${gap}pp behind best (${top}%)`;
}
// One sentence per line, so a tooltip never runs ideas together.
export const formulas = {
  overall: [`Each pillar counts by its number of tasks, up to ${pillarTaskCap}.`, "Pillars without a score are skipped."],
  pillar: ["Pillar scores average task scores.", "Tasks without a score are skipped."],
  lift: ["Lift = mean change over tasks scored in both modes for the same model, harness, and effort, in percentage points.", `Overall weights pillar lifts by task count, up to ${pillarTaskCap}.`],
};
export const unscored = (count: number) => `${count} ${count === 1 ? "trial has" : "trials have"} no score yet.`;
// A string splits on newlines; each line shows on its own row.
export type Lines = string | string[];
const toLines = (text: Lines) => typeof text === "string" ? text.split("\n") : text;
// Tooltip body: plain lines, optional secondary lines below a rule, then bullets below a rule.
export function TipBody({ text, extra, bullets }: { text?: Lines; extra?: Lines; bullets?: string[] }) {
  const extraLines = extra !== undefined ? toLines(extra).filter(Boolean) : [];
  return <>{text !== undefined && <span className="tip-lines">{toLines(text).map((line, index) => <span key={index}>{line}</span>)}</span>}
    {extraLines.length > 0 && <span className="tip-lines">{extraLines.map((line, index) => <span key={index}>{line}</span>)}</span>}
    {bullets && bullets.length > 0 && <ul className="tip-bullets">{bullets.map((line) => <li key={line}>{line}</li>)}</ul>}</>;
}
export function Hint({ text, extra, bullets, children }: { text?: Lines; extra?: Lines; bullets?: string[]; children: React.ReactElement }) {
  return <Tooltip disableHoverableContent><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent className="tip max-w-[min(90vw,480px)]"><TipBody text={text} extra={extra} bullets={bullets} /></TooltipContent></Tooltip>;
}

export function InfoHint({ label, text, align }: { label: string; text: Lines; align?: "start" | "center" | "end" }) {
  const tap = useTapTooltip();
  return <Tooltip {...tap.root} disableHoverableContent><TooltipTrigger asChild>
    <button type="button" className="info-hint" aria-label={`${label}: ${toLines(text).join(" ")}`}
      {...tap.trigger}><Info size={14} aria-hidden="true" /></button>
  </TooltipTrigger><TooltipContent align={align} className="tip max-w-[min(90vw,480px)]"><TipBody text={text} /></TooltipContent></Tooltip>;
}
// Sits in the corner of a score that still has planned trials without a score.
const UnscoredIcon = ({ count, ...props }: { count: number } & React.ComponentProps<"span">) =>
  <span {...props} className="unscored-info" role="img" aria-label={unscored(count)}><AlertTriangle aria-hidden="true" /></span>;
export function Unscored({ count }: { count: number }) {
  return <Hint text={unscored(count)}><UnscoredIcon count={count} /></Hint>;
}
// Marks a score that includes refused (purple), defensive (slate) or rerouted trials, apart from the amber unscored icon.
// The tooltip bullets take the mark's color.
const markIcons = { refusal: ShieldBan, defensive: ShieldAlert, reroute: Split };
type MarkProps = { kind: keyof typeof markIcons; lines: string[] };
function MarkIcon({ kind, lines, ...props }: MarkProps & React.ComponentProps<"span">) {
  const Icon = markIcons[kind];
  return <span {...props} className={`${kind}-info`} role="img" aria-label={sentences(lines)} tabIndex={0}><Icon aria-hidden="true" /></span>;
}
function Mark({ kind, lines }: MarkProps) {
  return <Tooltip disableHoverableContent><TooltipTrigger asChild><MarkIcon kind={kind} lines={lines} /></TooltipTrigger>
    <TooltipContent className="tip max-w-[min(90vw,480px)]" data-kind={kind}><TipBody bullets={lines} /></TooltipContent></Tooltip>;
}
// Corner icons for one score, side by side: refused, defensive, reroute, then unscored.
// `plain` leaves out each icon's own tooltip, for the task matrix, where one shared tooltip explains them all.
export function CornerMarks({ missing = 0, refusal, defensive, reroute, plain = false }: {
  missing?: number; refusal?: string[]; defensive?: string[]; reroute?: string[]; plain?: boolean;
}) {
  if (!missing && !refusal && !defensive && !reroute) return null;
  const One = plain ? MarkIcon : Mark;
  return <span className="corner-marks">{refusal && <One kind="refusal" lines={refusal} />}{defensive && <One kind="defensive" lines={defensive} />}{reroute && <One kind="reroute" lines={reroute} />}
    {missing > 0 && (plain ? <UnscoredIcon count={missing} /> : <Unscored count={missing} />)}</span>;
}
export function RefusalRatio({ ratio }: { ratio: string }) {
  return <span className="refusal-ratio" aria-hidden="true"><ShieldBan size={12} />{ratio}</span>;
}

export function UpliftSubline({ text, tone = "flat" }: { text: string; tone?: "up" | "down" | "flat" }) {
  return <span className="uplift-subline" data-tone={tone} aria-hidden="true">{text}</span>;
}

export function Score({ score, lift, onOpen, label, peers, best, empty = "No trials yet", missing = 0, refusal, defensive, reroute, ratio, subline, extraHint }: {
  score: number | null; lift?: number | null; onOpen: () => void; label: string;
  peers: Peers; best: string; empty?: string; missing?: number;
  refusal?: string[]; defensive?: string[]; reroute?: string[]; ratio?: string;
  subline?: { text: string; tone?: "up" | "down" | "flat" };
  extraHint?: string[];
}) {
  const note = score !== null && missing > 0 ? unscored(missing) : "";
  const hasLift = lift !== undefined && lift !== null;
  const hint = score === null ? [empty] : [standing(score, peers, best), ...(hasLift ? formulas.lift : [])];
  const extraLabel = extraHint?.length ? ` ${extraHint.map((line) => /[.!?]$/.test(line) ? line : `${line}.`).join(" ")}` : "";
  return <div className="score-wrap"><Hint text={hint} extra={score === null ? undefined : extraHint} bullets={ratio ? refusal : undefined}>
    <button className="score-cell" {...tile(score, peers)} onClick={onOpen}
      aria-label={`${label}. ${score === null ? empty : percent(score)}.${extraLabel}${note && ` ${note}`}${refusal ? ` ${sentences(refusal)}` : ""}${defensive ? ` ${sentences(defensive)}` : ""}${reroute ? ` ${sentences(reroute)}` : ""} Open details.`}>
      <span>{percent(score)}</span>
      {ratio && <RefusalRatio ratio={ratio} />}
      {subline && <UpliftSubline text={subline.text} tone={subline.tone} />}
      {hasLift && <small className={lift < 0 ? "negative" : "lift"}>{pp(lift)}</small>}
    </button>
  </Hint><CornerMarks missing={note ? missing : 0} refusal={ratio ? undefined : refusal} defensive={defensive} reroute={reroute} /></div>;
}
