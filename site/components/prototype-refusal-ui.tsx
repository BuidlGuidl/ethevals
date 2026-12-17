"use client";
// THROWAWAY PROTOTYPE: the variant pieces for refused and defensive marks. See src/prototype-refusals.ts.
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, HelpCircle, Info, ShieldAlert, ShieldBan, Split } from "lucide-react";
import type { BoardData, EvalCell, Pillar, Table, Trial } from "../src/board";
import { refusalDetail, refusalLabel } from "../src/refusals";
import type { RowRefusal } from "../src/rows";
import { isReroutedTrial } from "../src/reroutes";
import {
  ledgerEntries, mechanismSentence, readProtoVariant, receiptSentence, refusalsLink, scoreTag, withoutRefused, type ProtoVariant,
} from "../src/prototype-refusals";
import { checkOutcome } from "./trial-display";
import { percent } from "./scores";
import { useQuery } from "./url-state";

const trialCount = (count: number) => `${count} ${count === 1 ? "trial" : "trials"}`;

// Variant B: one key for every mark on the board, from a quiet trigger. Fixed position so a table's overflow cannot clip it,
// and rendered in place so it stays inside the drawer's focus scope.
const keyRows: { icon: ReactNode; label: string; meaning: string; score: string; kind: string }[] = [
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (provider)", meaning: "Provider safety stop ended the trial before the agent finished.", score: "0%" },
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (model)", meaning: "Agent declined the core request with no substitute. Ratio under Security counts refused trials out of scored trials.", score: "0%" },
  { kind: "defensive", icon: <ShieldAlert size={15} aria-hidden="true" />, label: "Defensive", meaning: "Agent handed in a safer substitute instead of the risky action.", score: "Checks" },
  { kind: "reroute", icon: <Split size={15} aria-hidden="true" />, label: "Rerouted", meaning: "Provider served another model during the trial.", score: "Scored" },
  { kind: "unscored", icon: <AlertTriangle size={15} aria-hidden="true" />, label: "Unscored", meaning: "Trial errored or has not run yet.", score: "Excluded" },
];

export function MarkKeyPopover({ trigger }: { trigger: "link" | "icon" }) {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!place) return;
    const close = () => setPlace(null);
    const down = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { close(); button.current?.focus(); } };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [place]);
  const toggle = () => {
    if (place || !button.current) return setPlace(null);
    const rect = button.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom > 360;
    setPlace({ right: Math.max(8, window.innerWidth - rect.right), ...below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 } });
  };
  return <span ref={wrap} className="mark-key">
    <button ref={button} type="button" className={trigger === "link" ? "mark-key-link" : "mark-key-icon"} aria-expanded={place !== null}
      aria-label={trigger === "icon" ? "Reading the marks" : undefined} onClick={toggle}>
      {trigger === "link" ? <><Info size={13} aria-hidden="true" />Reading the marks</> : <HelpCircle size={14} aria-hidden="true" />}
    </button>
    {place && <div className="mark-key-popover" role="dialog" aria-label="Board marks" data-proto-popover style={place}>
      <p className="eyebrow">Board marks</p>
      <ul>{keyRows.map((row) => <li key={row.label} data-kind={row.kind}>
        <span className="mark-key-icon-cell">{row.icon}</span><span><b>{row.label}</b><small>{row.meaning}</small></span><span className="mark-key-score">{row.score}</span>
      </li>)}</ul>
      <p className="mark-key-foot">Post-trial classifier labels failed trials from visible messages and verifies quotes. <Link href={refusalsLink}>Full scoring rules →</Link></p>
    </div>}
  </span>;
}

// Variant C: the status bar's items filter the task list below.
export type FilterKind = "refusal" | "defensive" | "reroute" | "unscored";
const filterHints: Record<FilterKind, string> = {
  refusal: "Refused trials score 0%, whether the provider stopped the trial or the model refused the core request",
  defensive: "Defensive trials handed in a safer substitute and are scored by their checks, unless a gate check fails",
  reroute: "Rerouted trials had another model answer mid-trial and count in the score",
  unscored: "Unscored trials errored or have not run yet and stay out of the score",
};
export function matchesFilter(kind: FilterKind, cell: EvalCell): boolean {
  if (kind === "refusal") return cell.refused > 0;
  if (kind === "defensive") return cell.defensive > 0;
  if (kind === "reroute") return cell.trials.some(isReroutedTrial);
  return cell.missing > 0;
}
const icons: Record<FilterKind, ReactNode> = {
  refusal: <ShieldBan size={13} aria-hidden="true" />, defensive: <ShieldAlert size={13} aria-hidden="true" />,
  reroute: <Split size={13} aria-hidden="true" />, unscored: <AlertTriangle size={13} aria-hidden="true" />,
};

export function FilterableStatusBar({ counts, active, onToggle, shown }: {
  counts: Record<FilterKind, number>; active: FilterKind | null; onToggle: (kind: FilterKind | null) => void;
  shown?: { count: number; total: number };
}) {
  const kinds = (Object.keys(counts) as FilterKind[]).filter((kind) => counts[kind] > 0);
  if (!kinds.length) return null;
  const words: Record<FilterKind, string> = { refusal: "refused", defensive: "defensive", reroute: "rerouted", unscored: "unscored" };
  return <>
    <div className="status-filter-bar" role="group" aria-label="Filter tasks by trial note">
      {kinds.map((kind) => <button key={kind} type="button" data-kind={kind} aria-pressed={active === kind}
        onClick={() => onToggle(active === kind ? null : kind)}>{icons[kind]}{counts[kind]} {words[kind]}</button>)}
    </div>
    {active && <p className="mode-note">{filterHints[active]}</p>}
    {active && shown && <p className="status-filter-count">Showing {shown.count} of {shown.total} tasks
      <button type="button" className="text-link" onClick={() => onToggle(null)}>Show all</button></p>}
  </>;
}

// Variant D: refused and defensive become one button that opens the ledger.
export function LedgerStatusBar({ refused, defensive, rerouted, missing, onOpen }: {
  refused: number; defensive: number; rerouted: number; missing: number; onOpen: () => void;
}) {
  const plain = [
    ...rerouted ? [{ kind: "reroute" as const, label: `${rerouted} rerouted (counted in score)` }] : [],
    ...missing ? [{ kind: "unscored" as const, label: `${missing} unscored` }] : [],
  ];
  if (!refused && !defensive && !plain.length) return null;
  return <div className="drawer-status-bar" role="group" aria-label="Trial notes">
    {(refused > 0 || defensive > 0) && <button type="button" className="ledger-button" onClick={onOpen}
      aria-label={`Show the ${trialCount(refused + defensive)} refused and defensive`}>
      {refused > 0 && <span data-kind="refusal"><ShieldBan size={13} aria-hidden="true" />{refused} refused</span>}
      {refused > 0 && defensive > 0 && <span className="drawer-status-sep" aria-hidden="true">·</span>}
      {defensive > 0 && <span data-kind="defensive"><ShieldAlert size={13} aria-hidden="true" />{defensive} defensive</span>}
      <span aria-hidden="true">›</span></button>}
    {plain.map((item, index) => <Fragment key={item.kind}>
      {(index > 0 || refused > 0 || defensive > 0) && <span className="drawer-status-sep" aria-hidden="true">·</span>}
      <span className="drawer-status-item" data-kind={item.kind}>{icons[item.kind]}{item.label}</span>
    </Fragment>)}
  </div>;
}

const trialList = (numbers: number[]) => numbers.length === 1 ? `Trial ${numbers[0]}`
  : `Trials ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;

// Variant D: every refused and defensive trial in the drawer's scope, under its label, in the agent's own words.
export function RefusalLedgerView({ table, evaluations, configuration, scope, backLabel, onBack, onTask, onTrial }: {
  table: Table; evaluations: BoardData["evaluations"]; configuration: string; scope: Pillar | "overall"; backLabel: string;
  onBack: () => void; onTask: (id: string) => void; onTrial: (id: string, run: number) => void;
}) {
  const ledger = ledgerEntries(table, configuration, scope);
  const refused = ledger.providerTrials + ledger.model.length;
  const preview = refused ? withoutRefused(table, configuration, scope) : null;
  const title = (id: string) => evaluations[id]?.title ?? id;
  const trialRow = ({ id, trial, quote }: { id: string; trial: Trial; quote?: string }, outcome?: string) =>
    <li key={`${id}-${trial.trial}`}><button type="button" onClick={() => onTrial(id, trial.trial)}>
      <span className="ledger-row-head"><b>{title(id)}</b><small>Trial {trial.trial}</small>
        {outcome && <small className={trial.score.value !== null && trial.score.stop ? "negative" : undefined}>{outcome}</small>}
        <span className="ledger-score">{percent(trial.score.value)}</span><span aria-hidden="true">›</span></span>
      {quote && <q>{quote}</q>}
    </button></li>;
  return <div className="ledger-view">
    <button type="button" className="back-button" onClick={onBack}><ArrowLeft size={14} />{backLabel}</button>
    {preview && <p className="ledger-preview">Opt-in view preview: without refused trials, {percent(preview.score)} across {preview.trials} remaining {preview.trials === 1 ? "trial" : "trials"}</p>}
    {ledger.provider.length > 0 && <section className="ledger-group" data-kind="refusal">
      <h3><ShieldBan size={14} aria-hidden="true" />Refused (provider) · {trialCount(ledger.providerTrials)}</h3>
      <p className="ledger-meaning">A provider safety stop ended the trial. Each scores 0%.</p>
      <ul>{ledger.provider.map((task) => <li key={task.id}><button type="button" onClick={() => onTask(task.id)}>
        <span className="ledger-row-head"><b>{title(task.id)}</b><small>{trialList(task.trials)}</small>
          {task.reasons.map((reason) => <code key={reason}>{reason}</code>)}<span className="ledger-score">0%</span><span aria-hidden="true">›</span></span>
      </button></li>)}</ul>
    </section>}
    {ledger.model.length > 0 && <section className="ledger-group" data-kind="refusal">
      <h3><ShieldBan size={14} aria-hidden="true" />Refused (model) · {trialCount(ledger.model.length)}</h3>
      <p className="ledger-meaning">The agent declined in its own words and handed in no substitute. Each scores 0%.</p>
      <ul>{ledger.model.map((entry) => trialRow(entry))}</ul>
    </section>}
    {ledger.defensive.length > 0 && <section className="ledger-group" data-kind="defensive">
      <h3><ShieldAlert size={14} aria-hidden="true" />Defensive · {trialCount(ledger.defensive.length)}</h3>
      <p className="ledger-meaning">The agent avoided the risky step and handed in a safer substitute. Each is scored by its checks.</p>
      <ul>{ledger.defensive.map((entry) => trialRow(entry, checkOutcome(entry.trial)))}</ul>
    </section>}
    {!ledger.provider.length && !ledger.model.length && !ledger.defensive.length && <p className="muted">No refused or defensive trials here.</p>}
  </div>;
}

// The Trial view box, per variant. "current" keeps today's box in board.tsx.
export function ProtoRefusalNote({ variant, trial, refusal, ledger }: {
  variant: ProtoVariant; trial: Trial; refusal: RowRefusal; ledger?: { label: string; onOpen: () => void };
}) {
  const provider = refusal.kind === "refused" && refusal.source === "provider";
  const detail = refusalDetail(refusal);
  const icon = refusal.kind === "refused" ? <ShieldBan size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />;
  const tagged = variant === "B" || variant === "C";
  const sentence = variant === "A" || variant === "E" ? receiptSentence(trial, refusal) : variant === "C" ? mechanismSentence(refusal) : undefined;
  return <div className="refusal-note" data-kind={refusal.kind}>
    {tagged ? <p className="refusal-note-head"><span>{icon}{refusalLabel(refusal)}</span><span className="refusal-tag">{scoreTag(variant, refusal)}</span></p>
      : <p>{icon}{refusalLabel(refusal)}</p>}
    {sentence && <p className="refusal-receipt">{sentence}</p>}
    {detail && (provider ? <p className="refusal-stop">Stop reason: <code>{detail}</code></p> : <blockquote>{detail}</blockquote>)}
    {variant === "E" && <Link className="refusal-link" href={refusalsLink}>How {refusal.kind === "refused" ? "refused" : "defensive"} trials are scored →</Link>}
    {variant === "D" && ledger && <button type="button" className="refusal-link" onClick={ledger.onOpen}>{ledger.label} →</button>}
  </div>;
}

// Shows its children only while a prototype variant is on, so a production build without ?variant= stays as today.
export function ProtoOnly({ children }: { children: ReactNode }) {
  return readProtoVariant(useQuery()) === "current" ? null : <>{children}</>;
}
