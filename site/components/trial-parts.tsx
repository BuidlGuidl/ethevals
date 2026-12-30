"use client";

import { ShieldAlert, ShieldBan } from "lucide-react";
import type { DisplayEval, Trial } from "../src/board";
import { unwrapPrompt } from "../src/labels";
import { refusalDetail, refusalLabel, refusalReason } from "../src/refusals";
import type { RowRefusal } from "../src/rows";
import { refusalMeaning } from "./mark-legend";
import { InfoHint, elapsed, money, tokens } from "./scores";

// The parts of a task's drawer that the board and the skills page share.

export const Skeleton = ({ width }: { width: string }) => <span className="skeleton" style={{ width }} />;

export function TaskIntro({ evaluation }: { evaluation: DisplayEval }) {
  return <><p>{evaluation.description}</p>
    <details className="prompt-disclosure" open><summary>Instruction</summary><pre>{unwrapPrompt(evaluation.instruction)}</pre></details></>;
}

// Phones hide the Time, Tokens, and Cost columns, so the known ones sit under the trial's number there.
export function TrialSpend({ trial }: { trial: Trial }) {
  const parts = [trial.total_seconds !== null && elapsed(trial.total_seconds), trial.tokens !== null && `${tokens(trial.tokens)} tok`,
    trial.cost !== null && money(trial.cost)].filter((part) => part !== false);
  return parts.length ? <small className="run-mobile-meta">{parts.map((part, index) => <span key={index}>{index > 0 && "· "}{part}</span>)}</small> : null;
}

// The groups that a task's counted checks fall in, by check kind, in the order the drawer lists them.
export const checkGroups = (evaluation: Pick<DisplayEval, "answer">) => evaluation.answer
  ? [{ kind: "concept", label: "Checks", note: undefined }]
  : [{ kind: "gate", label: "Gate checks", note: "Did the model do what the instruction asked for? Any failure sets the trial score to 0%." },
    { kind: "judgment", label: "Judgment checks", note: "Did the model make sound Ethereum decisions beyond the instruction? Each check counts toward the trial score." },
    { kind: undefined, label: "Not counted", note: "From an older version of this task's checks. It does not count toward the trial score." }];

// `trial` names the trial where a view shows more than one.
export function RefusalNote({ refusal, loading, trial }: { refusal: RowRefusal; loading: boolean; trial?: string }) {
  const provider = refusal.kind === "refused" && refusal.source === "provider";
  const reason = refusalReason(refusal), detail = refusalDetail(refusal), label = refusalLabel(refusal);
  return <div className="refusal-note" data-kind={refusal.kind}>
    <div className="refusal-note-head"><span>{refusal.kind === "refused" ? <ShieldBan size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}{trial && `${trial} · `}{label}</span>
      <InfoHint label={label} text={refusalMeaning(refusal)} align="end" /></div>
    {loading && !provider ? <p className="refusal-reason" aria-hidden="true"><Skeleton width="70%" /></p>
      : reason && <p className="refusal-reason">{reason}</p>}
    {detail && (provider ? <p className="refusal-stop">Stop reason: <code>{detail}</code></p>
      : <figure className="refusal-quote"><figcaption className="refusal-quote-label">Model said</figcaption><blockquote>“{detail}”</blockquote></figure>)}</div>;
}
