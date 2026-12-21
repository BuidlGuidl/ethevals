"use client";

import { Fragment, useEffect, useRef, useState, type ReactElement } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowDown, ArrowUp, Check, X, AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { agentLabel, names, pillarClass, unwrapPrompt } from "../src/labels";
import { agentKey, pillarTaskCap, emptyTrialLabel, type BoardData, type Table, type DisplayEval as Eval, type EvalCell, type Pillar, type PillarRow, type Trial, type Agent } from "../src/board";
import { TopicFilters } from "../components/task-filters";
import { matrixFilters } from "../src/task-filters";
import { comparesModes, decodeSelection, encodeSelection, selectedRow, type Selection, type TrialMode } from "../src/selection";
import { Configuration } from "../components/configuration";
import { Logo } from "../components/logo";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "../components/ui/sheet";
import { TooltipProvider } from "../components/ui/tooltip";
import { Score, Hint, InfoHint, CornerMarks, unscored, peers, tile, percent, money, tokens, elapsed, Spend } from "../components/scores";
import { DrawerStatusBar, checkOutcome, entryLabels, notRunTrials, TrialDot, TrialDots, TrialLegend, TrialRerouteIcon, taskHint, trialHint, trialNote, trialScoreText, trialState } from "../components/trial-display";
import { filterDrawerTasks, tableHasMarks, type StatusKind } from "../src/marks";
import { MarkLegend, refusalMeaning } from "../components/mark-legend";
import { updateQuery, useQuery } from "../components/url-state";
import { cellRefusalSplit, defensiveBullets, isDefensiveTrial, isRefusedTrial, refusalBullets, refusalDetail, refusalLabel, refusalReason, scopeRefusalSplit, sentences, trialRefusal } from "../src/refusals";
import { SecuritySwitch, useSecurityView } from "../components/security-switch";
import { repo } from "../src/repo";
import { checkKind } from "../src/scoring";
import { boardRerouteLines, isReroutedTrial, reroutedCount, taskRerouteLines, taskRerouteScope, trialRerouteSentence } from "../src/reroutes";
import { readVariant, withVariant, type PrototypeVariant } from "../components/prototype-switcher";
import { formatDelta, harnessName, knowledgeOutcome, upliftDelta, upliftSubline, upliftTooltipLines, type KnowledgeOutcome } from "../components/knowledge-uplift";

type Sort = "overall" | Pillar;
type KnowledgeViewMode = "model-only" | "harness";
type OutcomeFilter = "all" | "recovered" | "regressed" | "missed" | "solved";

const knowledgeTooltips: Record<PrototypeVariant, string[]> = {
  A: [
    "Graded model-only — no harness, no tools, no web.",
    "Open any score to see how much its harness recovers.",
  ],
  B: [
    "Primary score: model-only (no harness, no tools, no web) — counts in Overall.",
    "Sub-line: same questions run with the model’s harness.",
  ],
  C: [
    "Graded model-only — no harness, no tools, no web.",
    "The edge bar previews each model’s score with its harness. Open any score for details.",
  ],
};

function HarnessPill({ modelOnly, withHarness, compact = false }: {
  modelOnly: EvalCell | undefined; withHarness: EvalCell | undefined; compact?: boolean;
}) {
  const outcome = knowledgeOutcome(modelOnly, withHarness);
  const agScore = withHarness?.score ?? null;
  if (agScore === null) return <span className="harness-pill" data-outcome="other" title={withHarness ? emptyTrialLabel(withHarness) : "No harness trials yet"}>–</span>;
  const prefix = outcome === "recovered" || outcome === "regressed" ? "→ " : "= ";
  const label = compact ? `${prefix}${percent(agScore)}` : `${prefix}${percent(agScore)}`;
  const tip = outcome === "recovered" ? "Recovered with harness"
    : outcome === "regressed" ? "Scored lower with harness"
    : outcome === "solved" ? "Solved cold and with harness" : "Same score with harness";
  return <span className="harness-pill" data-outcome={outcome} title={tip}>{label}</span>;
}

function UniformEvalRow({ evaluation, cell, row, onEval, trailing }: {
  evaluation: Eval; cell: EvalCell; row: ReturnType<typeof peers>;
  onEval: (evaluation: Eval) => void; trailing?: ReactElement | null;
}) {
  const chip = tile(cell.score, row);
  const rerouted = taskRerouteScope(cell), rerouteText = rerouted && sentences([rerouted]);
  return <button className="eval-list-row" onClick={() => onEval(evaluation)}>
    <span className="eval-list-title"><b>{evaluation.title}</b><small>{evaluation.id}</small></span>
    <span className="eval-list-result">
      <span className="task-cost"><Spend cost={cell.cost} tokens={cell.tokens} /></span>
      {cell.trials.length > 0 && <TrialDots trials={cell.trials} />}
      <span className="heat-chip" {...chip} title={cell.score === null ? emptyTrialLabel(cell) : rerouteText}>
        {rerouteText && <span className="heat-chip-mark" role="img" aria-label={rerouteText}><Split size={10} strokeWidth={2.5} aria-hidden="true" /></span>}
        <span>{percent(cell.score)}</span>
        {cell.score !== null && row.top !== null && <small className="heat-best">{chip["data-tone"] === "leader" ? "best" : `best ${row.top}%`}</small>}
      </span>
      {trailing}
    </span>
  </button>;
}

// Uniform native task list across Build, Act, Security, Overall, and Knowledge.
// Knowledge adapts its uplift presentation per prototype variant while keeping native row typography and heat chips.
function EvalList({ table, evaluations, agent, pillar, filter, onClear, onEval, compare, variant, knowledgeView, outcomeFilter }: {
  table: Table; evaluations: BoardData["evaluations"]; agent: Agent; pillar?: Pillar;
  filter: StatusKind | null; onClear: () => void; onEval: (evaluation: Eval) => void; compare?: PillarRow;
  variant: PrototypeVariant; knowledgeView: KnowledgeViewMode; outcomeFilter: OutcomeFilter;
}) {
  const key = agentKey(agent), scope = pillar ? table.pillars[pillar].cells[key] : table.summaries[key];
  const { groups, shown, total } = filterDrawerTasks(table, key, pillar, filter);
  const harness = harnessName(agent);

  const renderKnowledgeRows = (entries: PillarRow["evals"], isKnowledgePillar: boolean) => {
    const agentById = new Map(compare?.evals.map((item) => [item.id, item.cells[key]]) ?? []);
    const peerSource = isKnowledgePillar && variant === "A" && knowledgeView === "harness" && compare ? compare : table.pillars.knowledge;

    // Variant A (Knowledge pillar): clean native rows for either Model only or With Harness.
    if (isKnowledgePillar && variant === "A") {
      return entries.map((entry) => {
        const evaluation = evaluations[entry.id];
        const cell = knowledgeView === "harness" ? (agentById.get(entry.id) ?? entry.cells[key]) : entry.cells[key];
        const peerEntry = peerSource.evals.find((item) => item.id === entry.id) ?? entry;
        const row = peers(table.agents.map((other) => peerEntry.cells[agentKey(other)].score));
        return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval} />;
      });
    }

    // Variant B (Knowledge pillar): filterable by outcome, native row + compact harness arrow pill.
    if (isKnowledgePillar && variant === "B") {
      const filtered = outcomeFilter === "all" ? entries
        : entries.filter((entry) => knowledgeOutcome(entry.cells[key], agentById.get(entry.id)) === outcomeFilter);
      if (!filtered.length) return <p className="muted px-3 py-4 text-xs">No questions in this group.</p>;
      return filtered.map((entry) => {
        const evaluation = evaluations[entry.id], cell = entry.cells[key], agentCell = agentById.get(entry.id);
        const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score));
        return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval}
          trailing={<HarnessPill modelOnly={cell} withHarness={agentCell} />} />;
      });
    }

    // Variant C (Knowledge pillar): grouped by uplift outcome (Recovered → Regressed → Missed → Solved cold).
    if (isKnowledgePillar && variant === "C") {
      const buckets: { kind: KnowledgeOutcome; label: string; entries: PillarRow["evals"] }[] = [
        { kind: "recovered", label: `Recovered with ${harness}`, entries: [] },
        { kind: "regressed", label: `Regressed with ${harness}`, entries: [] },
        { kind: "missed", label: "Missed in both", entries: [] },
        { kind: "solved", label: "Solved cold", entries: [] },
        { kind: "other", label: "Other", entries: [] },
      ];
      for (const entry of entries) {
        const kind = knowledgeOutcome(entry.cells[key], agentById.get(entry.id));
        buckets.find((bucket) => bucket.kind === kind)!.entries.push(entry);
      }
      return buckets.filter((bucket) => bucket.entries.length > 0).map((bucket) =>
        <div key={bucket.kind} className="outcome-group" data-outcome={bucket.kind}>
          <div className="outcome-group-head"><span>{bucket.label}</span><small>{bucket.entries.length}</small></div>
          {bucket.entries.map((entry) => {
            const evaluation = evaluations[entry.id], cell = entry.cells[key], agentCell = agentById.get(entry.id);
            const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score));
            return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval}
              trailing={<HarnessPill modelOnly={cell} withHarness={agentCell} />} />;
          })}
        </div>
      );
    }

    // Overall drawer: Knowledge uses uniform native rows matching Build/Act/Security.
    // Variants B & C add a quiet recovery/regression tag only when the harness changed the score.
    return entries.map((entry) => {
      const evaluation = evaluations[entry.id], cell = entry.cells[key], agentCell = agentById.get(entry.id);
      const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score));
      const outcome = knowledgeOutcome(cell, agentCell);
      const trailing = variant !== "A" && (outcome === "recovered" || outcome === "regressed")
        ? <HarnessPill modelOnly={cell} withHarness={agentCell} compact /> : null;
      return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval} trailing={trailing} />;
    });
  };

  return <div className="eval-list">
    {filter && <p className="flex items-center justify-between text-[11px] text-muted tabular-nums mb-3">
      <span>{shown} of {total} tasks</span><button type="button" className="text-link" onClick={onClear}>Clear filter</button></p>}
    <TrialLegend refused={scope.refused > 0} defensive={scope.defensive > 0} />
    {groups.map(({ value, entries }) =>
      <section key={value} className={pillarClass(value)}>
        {!pillar && <h3>{names[value]}{value === "knowledge" && <small className="pillar-subtag">model-only</small>}</h3>}
        {value === "knowledge" && compare
          ? renderKnowledgeRows(entries, pillar === "knowledge")
          : entries.map((entry) => {
            const evaluation = evaluations[entry.id], cell = entry.cells[key];
            const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score));
            return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval} />;
          })}
        {!filter && table.pillars[value].cells[key].state === "empty" && <p className="muted">No tasks yet.</p>}
      </section>)}
  </div>;
}

// A rerouted trial's number gets its icon beside it.
const TrialLabel = ({ trial, children }: { trial: Trial; children: ReactElement }) => isReroutedTrial(trial)
  ? <span className="trial-label-cell">{children}<TrialRerouteIcon trial={trial} /></span> : children;

function TaskIntro({ evaluation }: { evaluation: Eval }) {
  return <>
    <p>{evaluation.description}</p>
    <details className="prompt-disclosure" open><summary>Instruction</summary><pre>{unwrapPrompt(evaluation.instruction)}</pre>
    </details>
  </>;
}

function EvalView({ evaluation, trials, notRun, onRun }: { evaluation: Eval; trials: Trial[]; notRun: number[]; onRun: (run: number) => void }) {
  return <>
    <TaskIntro evaluation={evaluation} />
    <section className="detail-section"><h3>Trials</h3><TrialsTable trials={trials} notRun={notRun} onRun={onRun} /></section>
  </>;
}

// Variant A header: clean 2-tab switcher between Model only and With <Harness>.
function KnowledgeToggleHeader({ agent, modelOnly, withHarness, active, onChange }: {
  agent: Agent; modelOnly: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  withHarness: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  active: KnowledgeViewMode; onChange: (value: KnowledgeViewMode) => void;
}) {
  const delta = upliftDelta(modelOnly?.score ?? null, withHarness?.score ?? null);
  const harness = harnessName(agent);
  return <div className="knowledge-switch" role="tablist" aria-label="Knowledge view">
    <button type="button" role="tab" aria-selected={active === "model-only"} onClick={() => onChange("model-only")}>
      <div>
        <span className="eyebrow">Model only <span className="knowledge-chip-note">· counts in Overall</span></span>
        <small><Spend cost={modelOnly?.cost ?? null} tokens={modelOnly?.tokens ?? null} /> · {scoredTrials(modelOnly?.total ?? 0)}</small>
      </div>
      <b>{percent(modelOnly?.score ?? null)}</b>
    </button>
    <button type="button" role="tab" aria-selected={active === "harness"} onClick={() => onChange("harness")}>
      <div>
        <span className="eyebrow">With {harness}{delta !== null && delta !== 0 && <span className="uplift-inline-delta" data-tone={delta > 0 ? "up" : "down"}> {formatDelta(delta)}</span>}</span>
        <small><Spend cost={withHarness?.cost ?? null} tokens={withHarness?.tokens ?? null} /> · {scoredTrials(withHarness?.total ?? 0)}</small>
      </div>
      <b>{percent(withHarness?.score ?? null)}</b>
    </button>
  </div>;
}

// Variant B header: uplift flow banner + outcome filter chips.
function KnowledgeUpliftHeader({ agent, modelOnly, withHarness, entries, agentKnowledge, agentKeyStr, activeFilter, onFilter }: {
  agent: Agent; modelOnly: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  withHarness: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  entries: PillarRow["evals"]; agentKnowledge: PillarRow; agentKeyStr: string;
  activeFilter: OutcomeFilter; onFilter: (value: OutcomeFilter) => void;
}) {
  const delta = upliftDelta(modelOnly?.score ?? null, withHarness?.score ?? null);
  const harness = harnessName(agent);
  const agentById = new Map(agentKnowledge.evals.map((item) => [item.id, item.cells[agentKeyStr]]));
  const counts = { recovered: 0, regressed: 0, missed: 0, solved: 0 };
  for (const entry of entries) {
    const kind = knowledgeOutcome(entry.cells[agentKeyStr], agentById.get(entry.id));
    if (kind in counts) counts[kind as keyof typeof counts]++;
  }
  const filters: { id: OutcomeFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: entries.length },
    ...(counts.recovered ? [{ id: "recovered" as const, label: "Recovered", count: counts.recovered }] : []),
    ...(counts.regressed ? [{ id: "regressed" as const, label: "Regressed", count: counts.regressed }] : []),
    ...(counts.missed ? [{ id: "missed" as const, label: "Missed in both", count: counts.missed }] : []),
    ...(counts.solved ? [{ id: "solved" as const, label: "Solved cold", count: counts.solved }] : []),
  ];
  return <div className="uplift-header-stack">
    <div className="uplift-banner" role="group" aria-label="Model only and harness uplift summary">
      <div className="uplift-side">
        <span className="eyebrow">Model only</span>
        <b>{percent(modelOnly?.score ?? null)}</b>
        <small>{scoredTrials(modelOnly?.total ?? 0)} · <Spend cost={modelOnly?.cost ?? null} tokens={modelOnly?.tokens ?? null} /></small>
      </div>
      <div className="uplift-bridge">
        <span className="uplift-delta-pill" data-tone={delta === null || delta === 0 ? "flat" : delta > 0 ? "up" : "down"}>
          {delta === null ? "–" : delta === 0 ? "0pp" : formatDelta(delta)}
        </span>
        <small>{harness} uplift</small>
      </div>
      <div className="uplift-side uplift-side-end">
        <span className="eyebrow">With {harness}</span>
        <b>{percent(withHarness?.score ?? null)}</b>
        <small>{scoredTrials(withHarness?.total ?? 0)} · <Spend cost={withHarness?.cost ?? null} tokens={withHarness?.tokens ?? null} /></small>
      </div>
    </div>
    <div className="uplift-filters" role="group" aria-label="Filter Knowledge questions by outcome">
      {filters.map((item) => <button key={item.id} type="button" data-outcome={item.id} aria-pressed={activeFilter === item.id}
        onClick={() => onFilter(item.id)}>
        {item.label} <span>{item.count}</span>
      </button>)}
    </div>
  </div>;
}

// Variant C header: paired visual reach track.
function KnowledgeReachHeader({ agent, modelOnly, withHarness }: {
  agent: Agent; modelOnly: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  withHarness: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
}) {
  const mo = modelOnly?.score ?? null, ag = withHarness?.score ?? null;
  const delta = upliftDelta(mo, ag);
  const harness = harnessName(agent);
  const b = mo === null ? 0 : Math.round(mo * 100);
  const t = ag === null ? b : Math.round(ag * 100);
  const lo = Math.min(b, t), hi = Math.max(b, t);
  return <div className="reach-summary" role="group" aria-label="Model only baseline and harness reach">
    <div className="reach-summary-top">
      <span><span className="eyebrow">Model only</span> <b>{percent(mo)}</b></span>
      <span><span className="eyebrow">With {harness}</span> <b>{percent(ag)}</b>
        {delta !== null && <em className="uplift-inline-delta" data-tone={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}> ({formatDelta(delta)})</em>}
      </span>
    </div>
    <div className="reach-track" aria-hidden="true">
      <span className="reach-track-base" style={{ width: `${lo}%` }} />
      {hi > lo && <span className={t >= b ? "reach-track-gain" : "reach-track-drop"} style={{ left: `${lo}%`, width: `${hi - lo}%` }} />}
    </div>
    <div className="reach-summary-meta">
      <small>Model only: {scoredTrials(modelOnly?.total ?? 0)} · <Spend cost={modelOnly?.cost ?? null} tokens={modelOnly?.tokens ?? null} /></small>
      <small>{harness}: {scoredTrials(withHarness?.total ?? 0)} · <Spend cost={withHarness?.cost ?? null} tokens={withHarness?.tokens ?? null} /></small>
    </div>
  </div>;
}

// A Knowledge task's trials in both runs: Model only first (counts in Knowledge & Overall), then With <Harness> (uplift).
function KnowledgeView({ evaluation, agent, cells, rowPeers, onRun }: {
  evaluation: Eval; agent: Agent; cells: { mode: TrialMode; cell: EvalCell | undefined }[];
  rowPeers: ReturnType<typeof peers>; onRun: (run: number, mode: TrialMode) => void;
}) {
  const harness = harnessName(agent);
  const moCell = cells.find((c) => c.mode === "model-only")?.cell;
  const agCell = cells.find((c) => c.mode === "agent")?.cell;
  const outcome = knowledgeOutcome(moCell, agCell);
  const delta = upliftDelta(moCell?.score ?? null, agCell?.score ?? null);
  return <>
    <TaskIntro evaluation={evaluation} />
    {cells.map(({ mode, cell }) => {
      const isModelOnly = mode === "model-only";
      const heading = isModelOnly ? "Model only" : `With ${harness}`;
      return <section key={mode} className="detail-section mode-section">
        <div className="mode-section-head">
          <div className="mode-section-title">
            <h3>{heading}</h3>
            {isModelOnly
              ? <span className="heat-pill" {...tile(cell?.score ?? null, rowPeers)}>{percent(cell?.score ?? null)}</span>
              : <>
                <span className="harness-pill" data-outcome={outcome}>{percent(cell?.score ?? null)}</span>
                {delta !== null && delta !== 0 && <span className="uplift-outcome-badge" data-outcome={outcome}>
                  {delta > 0 ? `Recovered ${formatDelta(delta)}` : `Regressed ${formatDelta(delta)}`}
                </span>}
              </>}
          </div>
          <span className="mode-section-meta">
            {isModelOnly && <span className="muted">no harness, no tools, no web · </span>}
            {scoredTrials(cell?.total ?? 0)} · <Spend cost={cell?.cost ?? null} tokens={cell?.tokens ?? null} />
          </span>
        </div>
        <TrialsTable trials={cell?.trials ?? []} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onRun(run, mode)} label={`${heading} trials`} />
      </section>;
    })}
  </>;
}

function TrialsTable({ trials, notRun, onRun, label = "Trials" }: { trials: Trial[]; notRun: number[]; onRun: (run: number) => void; label?: string }) {
  // Saved trials and planned trials that never ran, in trial order.
  const rows = [...trials.map((trial) => ({ trial: trial.trial, saved: trial })), ...notRun.map((trial) => ({ trial, saved: undefined }))]
    .sort((a, b) => a.trial - b.trial);
  return rows.length ?
      <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label={`${label}. Scroll horizontally for all columns.`}>
        <table className="runs-table"><caption className="sr-only">Trials for this task and model. Open a row for checks and trajectories.</caption>
          <thead><tr>{["Trial", "Trial score", "Checks", "Time", "Tokens", "Cost"].map((label) => <th scope="col" key={label}>{label}</th>)}<th scope="col"><span className="sr-only">Open trial</span></th></tr></thead>
          <tbody>{rows.map(({ trial: number, saved: trial }) => !trial ? <tr key={number} className="not-run">
            <td>Trial {number}</td><td>Not run yet</td>{[0, 1, 2, 3].map((index) => <td key={index}>–</td>)}<td aria-hidden="true" /></tr>
            : <tr key={trial.trial}><td><TrialLabel trial={trial}><button className="run-open" onClick={() => onRun(trial.trial)}
            aria-label={`${trialHint(trial)}. Open trial.`}>Trial {trial.trial}</button></TrialLabel></td>
            <td><span className="trial-score"><TrialDot state={trialState(trial)} />{trialScoreText(trial)}</span></td>
            {isDefensiveTrial(trial) ? <td><DefensiveChecks trial={trial} /></td>
              : <td className={isRefusedTrial(trial) ? "refusal-text" : trial.score.value !== null && trial.score.stop ? "negative" : undefined}>{trial.score.value === null ? "–" : trialNote(trial)}</td>}
            <td>{elapsed(trial.total_seconds)}</td><td>{tokens(trial.tokens)}</td><td>{money(trial.cost)}</td><td aria-hidden="true">›</td></tr>)}</tbody></table>
      </div></div> : <p>No trials yet.</p>;
}

function DefensiveChecks({ trial }: { trial: Trial }) {
  const outcome = checkOutcome(trial, true);
  return <><span className="defensive-text">Defensive</span>
    {outcome && <><span className="muted"> · </span><span className={trial.score.value !== null && trial.score.stop ? "negative" : "muted"}>{outcome}</span></>}</>;
}

type Checks = [string, Trial["checks"][string]][];

function CheckList({ checks }: { checks: Checks }) {
  return <ul className="checks">{checks.map(([name, check]) => <li key={name}>
    <span className={check.passed ? "positive" : "negative"}>
      {check.passed ? <Check size={16} aria-label="Passed" /> : <X size={16} aria-label="Failed" />}
    </span><div><code>{name}</code><p>{check.reason}</p></div>
  </li>)}</ul>;
}

const checkNotes = {
  gate: "Did the model do what the instruction asked for? Any failure sets the trial score to 0%.",
  judgment: "Did the model make sound Ethereum decisions beyond the instruction? Each check counts toward the trial score.",
  notCounted: "From an older version of this task's checks. It does not count toward the trial score.",
};

function CheckGroup({ label, note, checks }: { label: string; note?: string; checks: Checks }) {
  const failed = checks.filter(([, check]) => !check.passed);
  const passed = checks.filter(([, check]) => check.passed);
  return <section className="check-group">
    <h3>{label} <span>{passed.length}/{checks.length}{note && <InfoHint label={label} text={note} />}</span></h3>
    <CheckList checks={[...failed, ...passed]} />
  </section>;
}

function RunView({ evaluation, trial, trials, onRun }: { evaluation: Eval; trial: Trial; trials: Trial[]; onRun: (run: number) => void }) {
  const checks = Object.entries(trial.checks);
  const reroute = trialRerouteSentence(trial);
  const refusal = trialRefusal(trial);
  const provider = refusal?.kind === "refused" && refusal.source === "provider";
  const reason = refusal && refusalReason(refusal);
  const detail = refusal && refusalDetail(refusal);
  const emptyTwice = trial.status === "failed" && trial.no_answer?.length === 2 && trial.no_answer.every((entry) => entry.kind === "empty");
  // The provider refusal note already explains an older row's failed no_answer check.
  const failedEntries = checks.filter(([name, check]) => !check.passed && checkKind(evaluation, name) === "entry"
    && !(name === "no_answer" && provider));
  const groups = (evaluation.answer
    ? [{ kind: "concept", label: "Checks", note: undefined }]
    : [{ kind: "gate", label: "Gate checks", note: checkNotes.gate },
      { kind: "judgment", label: "Judgment checks", note: checkNotes.judgment },
      { kind: undefined, label: "Not counted", note: checkNotes.notCounted }])
    .map((group) => ({ ...group, checks: checks.filter(([name]) => checkKind(evaluation, name) === group.kind) }))
    .filter((group) => group.checks.length > 0);
  const { score } = trial;
  return <>
    <div className="run-switcher" role="group" aria-label="Trials">{trials.map((run) => <button key={run.trial}
      aria-pressed={run.trial === trial.trial} aria-label={trialHint(run)} onClick={() => onRun(run.trial)}>
      Trial {run.trial}<TrialRerouteIcon trial={run} interactive={false} /> <TrialDot state={trialState(run)} /></button>)}</div>
    {score.value === null ? <p className="trial-error">
      <AlertTriangle size={14} aria-hidden="true" />This trial ended in an error, so it is left out of the score.
    </p> : trial.issue && <p className="issue">{trial.error_kind ?? trial.limit?.type ?? "Trial"}: {trial.issue}</p>}
    {refusal ? <div className="refusal-note" data-kind={refusal.kind}>
      <div className="refusal-note-head"><span>{refusal.kind === "refused" ? <ShieldBan size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}{refusalLabel(refusal)}</span>
        <InfoHint label={refusalLabel(refusal)} text={refusalMeaning(refusal)} align="end" /></div>
      {reason && <p className="refusal-reason">{reason}</p>}
      {detail && (provider ? <p className="refusal-stop">Stop reason: <code>{detail}</code></p>
        : <figure className="refusal-quote"><figcaption className="refusal-quote-label">Model said</figcaption><blockquote>“{detail}”</blockquote></figure>)}</div>
      : emptyTwice && <p className="negative">Empty reply</p>}
    {trial.limit && <p className="caution">{trial.limit.type} limit: {trial.limit.limit}{trial.limit.reason ? ` · ${trial.limit.reason}` : ""}</p>}
    {reroute && <p className="reroute-note"><Split size={14} aria-hidden="true" />{reroute}</p>}
    {score.value !== null && <div className="verifier-verdict">
      {failedEntries.map(([name, check]) => <p key={name} className="entry-check"><X size={16} className="negative" aria-hidden="true" />
        <b>{entryLabels[name]}</b><small>{check.reason}</small></p>)}
      {groups.map((group) => <CheckGroup key={`${trial.trial}-${group.kind}`} {...group} />)}
      {!failedEntries.length && !groups.length && !refusal && <p className="muted">No checks counted.</p>}
    </div>}
    <p className="muted">{trial.paid_by === "free" ? "No model spend" : `Paid by ${trial.paid_by === "plan" ? "subscription" : "API key"}`} · Cost at API prices</p>
    {trial.trajectoryUrl ? <div className="trajectory-links"><a className="button" href={trial.trajectoryUrl} target="_blank" rel="noreferrer">{trial.trajectoryUrl.startsWith("https://hub.harborframework.com/jobs/") ? "Open full trial on Harbor Hub ↗" : "Open trajectory ↗"}</a></div> : <p className="muted">Trajectory not published.</p>}
  </>;
}

export function Detail({ selection, data, onSelect, variant = "A" }: {
  selection: Selection; data: BoardData; onSelect: (selection: Selection) => void; variant?: PrototypeVariant;
}) {
  const { evaluation, pillar, agent, mode, fromList, trialMode } = selection;
  const table = data.tables[mode], key = agentKey(agent), summary = table.summaries[key];
  const compare = evaluation ? comparesModes(mode, evaluation) : mode === "agent" && pillar === "knowledge";
  const cell = evaluation ? selectedRow(data, mode, evaluation, trialMode)?.cells[key] : undefined;
  const trials = cell?.trials ?? [], trial = trials.find((value) => value.trial === selection.run);
  const runLevel = trial !== undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.closest(".sheet")?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [evaluation?.id, runLevel]);
  const scope = pillar ? table.pillars[pillar].cells[key] : summary;
  const taskCells = evaluation && compare
    ? (["model-only", "agent"] as const).map((value) => ({ mode: value, cell: selectedRow(data, mode, evaluation, value)?.cells[key] })) : [];
  const moKnowledgeCell = table.pillars.knowledge.cells[key];
  const agKnowledgeCell = data.agentKnowledge.cells[key];
  const rolledUp = !evaluation;
  const missing = rolledUp ? scope.missing : 0;
  const rerouted = rolledUp ? reroutedCount(table, key, pillar ?? "overall") : 0;
  const filterScope = `${key}|${mode}|${pillar ?? "overall"}`;
  const [filterState, setFilterState] = useState<{ scope: string; kind: StatusKind | null }>({ scope: filterScope, kind: null });
  if (filterState.scope !== filterScope) setFilterState({ scope: filterScope, kind: null });
  const filter = filterState.scope === filterScope ? filterState.kind : null;
  const toggleFilter = (kind: StatusKind | null) => setFilterState({ scope: filterScope, kind });

  // Knowledge drawer local UI state (Variant A toggle & Variant B outcome filter), reset when model changes.
  const [knowledgeState, setKnowledgeState] = useState<{ scope: string; view: KnowledgeViewMode; outcome: OutcomeFilter }>({
    scope: filterScope, view: "model-only", outcome: "all",
  });
  if (knowledgeState.scope !== filterScope) setKnowledgeState({ scope: filterScope, view: "model-only", outcome: "all" });
  const knowledgeView = knowledgeState.scope === filterScope ? knowledgeState.view : "model-only";
  const outcomeFilter = knowledgeState.scope === filterScope ? knowledgeState.outcome : "all";

  const taskRow = evaluation && compare ? selectedRow(data, mode, evaluation, "model-only") : undefined;
  const taskPeers = peers(taskRow ? table.agents.map((other) => taskRow.cells[agentKey(other)].score) : []);
  const spent = trial ? { cost: trial.cost, tokens: trial.tokens }
    : evaluation ? { cost: cell?.cost ?? null, tokens: cell?.tokens ?? null } : { cost: scope.cost, tokens: scope.tokens };
  const headerAgent = trial && compare && trialMode === "model-only" ? { ...agent, agent: null } : agent;
  const headerSubscription = trial ? trial.paid_by === "plan" : summary.subscription;
  const noTrials = compare
    ? moKnowledgeCell.score === null && agKnowledgeCell.score === null
    : summary.scores[pillar ?? "overall"] === null;
  return <TooltipProvider delayDuration={200}><div className="detail-body">
    <header className="drawer-header"><h1 ref={heading} tabIndex={-1} className={trial ? "run-heading" : undefined}>{trial ? <>
      Trial {trial.trial}/{trials.length} <span className="trial-heading-score">{trialScoreText(trial)}</span>
    </> : evaluation?.title ?? (pillar ? names[pillar] : "All pillars")}</h1>
      {trial && <p>{evaluation!.title}</p>}
      <Configuration agent={headerAgent} cost={spent.cost} tokens={spent.tokens} seconds={trial?.total_seconds} subscription={headerSubscription} showSpend={!(compare && !trial)} />
      {!evaluation && (compare
        ? variant === "A"
          ? <KnowledgeToggleHeader agent={agent} modelOnly={moKnowledgeCell} withHarness={agKnowledgeCell}
              active={knowledgeView} onChange={(view) => setKnowledgeState({ scope: filterScope, view, outcome: outcomeFilter })} />
          : variant === "B"
          ? <KnowledgeUpliftHeader agent={agent} modelOnly={moKnowledgeCell} withHarness={agKnowledgeCell}
              entries={table.pillars.knowledge.evals} agentKnowledge={data.agentKnowledge} agentKeyStr={key}
              activeFilter={outcomeFilter} onFilter={(outcome) => setKnowledgeState({ scope: filterScope, view: knowledgeView, outcome })} />
          : <KnowledgeReachHeader agent={agent} modelOnly={moKnowledgeCell} withHarness={agKnowledgeCell} />
        : <p className="drawer-score-line"><b>{percent(summary.scores[pillar ?? "overall"])}</b> · {scoredTrials(scope.total)}</p>)}
      {rolledUp && <DrawerStatusBar missing={missing} refused={scope.refused} defensive={scope.defensive} rerouted={rerouted}
        active={filter} onToggle={toggleFilter} />}
      {!evaluation && noTrials && <p className="muted">{pillar && table.pillars[pillar].cells[key].state === "empty" ? "No tasks yet" : "No trials yet"}</p>}
    </header>
    {trial ? <button className="back-button" onClick={() => onSelect({ ...selection, run: undefined, trialMode: undefined })}><ArrowLeft size={14} />All trials</button>
      : evaluation && fromList && <button className="back-button" onClick={() => onSelect({ agent, mode, pillar })}>
        <ArrowLeft size={14} />{pillar ? names[pillar] : "All pillars"}</button>}
    {trial && evaluation ? <RunView evaluation={evaluation} trial={trial} trials={trials} onRun={(run) => onSelect({ ...selection, run })} /> :
      evaluation && compare ? <KnowledgeView evaluation={evaluation} agent={agent} cells={taskCells} rowPeers={taskPeers}
        onRun={(run, value) => onSelect({ ...selection, run, trialMode: value })} /> :
      evaluation ? <EvalView evaluation={evaluation} trials={trials} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onSelect({ ...selection, run })} /> :
      <EvalList table={table} evaluations={data.evaluations} agent={agent} pillar={pillar} filter={filter} onClear={() => toggleFilter(null)}
        onEval={(value) => onSelect({ ...selection, evaluation: value, fromList: true })} compare={mode === "agent" ? data.agentKnowledge : undefined}
        variant={variant} knowledgeView={knowledgeView} outcomeFilter={outcomeFilter} />}
  </div></TooltipProvider>;
}

const scoredTrials = (count: number) => `${count} scored ${count === 1 ? "trial" : "trials"}`;

export default function Board({ data }: { data: BoardData }) {
  const query = useQuery();
  return <Results data={data} query={query} />;
}

// The board shows one flat four-pillar table. Older links that name a mode with ?mode= or ?evals= open it too.
export function Results({ data: base, query }: { data: BoardData; query: URLSearchParams }) {
  const variant = readVariant(query);
  const { data, included } = useSecurityView(base, query);
  const boardMode = "agent" as const;
  const [chosenSort, setSort] = useState<{ key: Sort; ascending: boolean }>({ key: "overall", ascending: false });
  const pushed = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const selection = decodeSelection(query, data);
  useEffect(() => { if (!selection) opener.current?.focus({ preventScroll: true }); }, [selection]);
  const table = data.tables[boardMode];
  const sort = chosenSort.key !== "overall" && !table.visible.includes(chosenSort.key)
    ? { key: "overall" as const, ascending: false } : chosenSort;
  const hasSecurity = table.pillars.security.evals.length > 0;
  const marks = tableHasMarks(table);
  const tasks = table.visible.flatMap((pillar) => table.pillars[pillar].evals.map((entry) => data.evaluations[entry.id]));
  const filters = matrixFilters(tasks, query, table.visible);
  const shown = new Set(filters.filtered.map((task) => task.id));
  const matrixRows = table.visible.map((pillar) => ({ pillar, entries: table.pillars[pillar].evals
    .filter((entry) => shown.has(entry.id)) }));
  const agentKnowledgeByTask = new Map(data.agentKnowledge.evals.map((entry) => [entry.id, entry.cells]));
  const select = (value: Selection) => {
    if (!selection) { pushed.current = true; opener.current = document.activeElement as HTMLElement | null; }
    updateQuery({ d: encodeSelection(value) }, !selection);
  };
  const close = () => {
    if (pushed.current) { pushed.current = false; window.history.back(); }
    else updateQuery({ d: null });
  };
  const value = (agent: Agent, key: Sort) => table.summaries[agentKey(agent)].scores[key];
  const agents = [...table.agents].sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key);
    return x === null ? y === null ? agentKey(a).localeCompare(agentKey(b)) : 1 : y === null ? -1 : (sort.ascending ? 1 : -1) * (x - y) || agentKey(a).localeCompare(agentKey(b));
  });
  const columns: [Sort, string][] = [["overall", "Overall"], ...table.visible.map((pillar): [Sort, string] => [pillar, names[pillar]])];
  const columnPeers = Object.fromEntries(columns.map(([key]) => [key, peers(table.agents.map((agent) => value(agent, key)))]));
  const matrixAgents = [...table.agents].sort((a, b) =>
    (table.summaries[agentKey(b)].scores.overall ?? -1) -
    (table.summaries[agentKey(a)].scores.overall ?? -1));
  const scoringNote = variant === "A"
    ? `Overall weights each pillar by task count, up to ${pillarTaskCap}. Knowledge is graded model-only (no harness, no tools, no web); open a score to see harness uplift.`
    : variant === "B"
    ? `Overall weights each pillar by task count, up to ${pillarTaskCap}. Knowledge counts the model-only score (no harness, no tools, no web); each tile’s sub-line shows the same questions with the model’s harness.`
    : `Overall weights each pillar by task count, up to ${pillarTaskCap}. Knowledge counts the model-only score (no harness, no tools, no web); the bottom bar previews each model’s score with its harness.`;
  const matrixNote = variant === "A"
    ? "Task scores average trial scores. Knowledge rows show model-only scores; open a cell to compare with the model’s harness. Tile color compares each score to the best on that task."
    : variant === "B"
    ? "Task scores average trial scores. Knowledge rows show model-only scores; a corner dot marks questions recovered by the model’s harness. Click any score to inspect trials."
    : "Task scores average trial scores. Knowledge rows show model-only scores; hover or open a cell to compare with the model’s harness. Tile color compares each score to the best on that task.";

  return <TooltipProvider delayDuration={200}><main id="main" className="page results-page">
    {data.demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <header className="hero"><div className="hero-brand"><h1 id="hero-logo" aria-label="ETH Evals"><Logo id="hero-gradient" /></h1>
      <p className="hero-plate"><span><b>{data.counts.evals}</b> tasks</span><span><b>{data.counts.agents}</b> models</span><span><b>{data.counts.runs.toLocaleString("en")}</b> trials</span></p></div>
      <p className="hero-tag">A practical benchmark on how models understand and operate on Ethereum.</p>
    </header>
    <section id="leaderboard" className="results-section"><div className="section-head"><div><h2>Results</h2><p>How models build, act, audit, and reason on Ethereum.</p></div>
      <Link className="text-link" href={withVariant(included ? "/compare/" : "/compare/?security=0", variant)}>Compare models →</Link></div>
      {(hasSecurity || marks) && <div className="toolbar"><div className="toolbar-end">{hasSecurity && <SecuritySwitch included={included} />}{marks && <MarkLegend trigger="toolbar" />}</div></div>}
      {agents.length ? <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Leaderboard. Scroll horizontally for all columns.">
        <table className="leaderboard"><caption className="sr-only">Model scores, sorted by {sort.key} {sort.ascending ? "ascending" : "descending"}</caption>
          <colgroup><col className="config-col" />{columns.map(([key]) => <col key={key} className="score-col" />)}</colgroup>
          <thead><tr><th scope="col" className="row-label">Model<small>harness · effort</small></th>
            {columns.map(([key, name]) => {
              const sorter = <button className="sort-button" onClick={() => setSort({ key, ascending: sort.key === key ? !sort.ascending : false })}>{name}{sort.key === key && (sort.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button>;
              return <th key={key} scope="col" aria-sort={sort.key === key ? sort.ascending ? "ascending" : "descending" : "none"}>
                {key === "knowledge" ? <span className="col-head">{sorter}<InfoHint label="Knowledge" text={knowledgeTooltips[variant]} align="end" /></span> : sorter}
              </th>;
            })}</tr></thead><tbody>{agents.map((agent) => <tr key={agentKey(agent)}><th scope="row" className="row-label"><Configuration agent={agent} cost={table.summaries[agentKey(agent)].cost} tokens={table.summaries[agentKey(agent)].tokens} subscription={table.summaries[agentKey(agent)].subscription} /></th>
              {columns.map(([key]) => {
                const aKey = agentKey(agent);
                const summary = key === "overall" ? table.summaries[aKey] : table.pillars[key].cells[aKey];
                const split = scopeRefusalSplit(table, aKey, key);
                const ratio = key === "security" && summary.refused ? `${summary.refused}/${summary.total}` : undefined;
                const scoreVal = value(agent, key);
                const agKnow = key === "knowledge" ? data.agentKnowledge.cells[aKey]?.score ?? null : null;
                const subline = key === "knowledge" && variant === "B" ? upliftSubline(scoreVal, agKnow) : undefined;
                const reachBar = key === "knowledge" && variant === "C" && scoreVal !== null && agKnow !== null
                  ? { base: scoreVal, target: agKnow } : undefined;
                const extraHint = key === "knowledge" ? upliftTooltipLines(agent, scoreVal, agKnow) : undefined;
                return <td key={key}>
                  <Score score={scoreVal}
                    peers={columnPeers[key]} best={key === "overall" ? "Best overall" : `Best in ${names[key]}`}
                    label={`${key === "overall" ? "Overall" : names[key]}, ${agentLabel(agent)}`}
                    empty={key !== "overall" && table.pillars[key].cells[aKey].state === "empty" ? "No tasks yet" : summary.errors ? "No scored trials" : "No trials yet"}
                    missing={summary.missing}
                    onOpen={() => select({ agent, mode: boardMode, pillar: key === "overall" ? undefined : key })} refusal={refusalBullets(split, ratio ? summary.total : undefined)} defensive={defensiveBullets(split)} ratio={ratio}
                    reroute={boardRerouteLines(table, aKey, key)}
                    subline={subline} reachBar={reachBar} extraHint={extraHint} /></td>;
              })}
            </tr>)}</tbody></table></div></div> :
        <div className="empty"><h3>No trials yet</h3><p>No published results match the current tasks. Browse the task catalog below.</p></div>}
      <div className="read-note" id="scoring">{scoringNote} {hasSecurity && included && "Turn off Include Security to exclude Security tasks for every model. "}Open any score for trials and trajectories. Green marks each column’s best scores.</div>
    </section>
    <section id="evals" className="results-section"><div className="section-head"><div><h2>Results by task</h2><p>See each model’s score on every task.</p></div>
      <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">How to add a task ↗</a></div>
      <div className="matrix-filters"><p className="eyebrow">{shown.size} {shown.size === 1 ? "task" : "tasks"}</p>
        <div className="task-areas" role="group" aria-label="Filter by pillar">
          {table.visible.map((pillar) => {
            const count = filters.forPillars.filter((task) => task.pillar === pillar).length;
            return <button type="button" key={pillar} className="badge" aria-pressed={pillar === filters.pillar}
              disabled={!count && pillar !== filters.pillar} onClick={() => updateQuery({ pillar: pillar === filters.pillar ? null : pillar })}>
              {names[pillar]} <span>{count}</span></button>;
          })}
        </div>
        <TopicFilters {...filters} />
      </div>
      {!shown.size ? <div className="empty task-filter-status"><span role="status">No tasks match these filters.</span>
        <button type="button" className="button" onClick={() => updateQuery({ pillar: null, topic: null })}>Clear filters</button>
      </div> : <div className="table-shell"><div className="table-scroll matrix-scroll" role="region" tabIndex={0} aria-label="Task matrix. Scroll for more tasks and models.">
        <table className="matrix" role="table"><caption className="sr-only">Task scores by model</caption><thead role="rowgroup"><tr role="row"><th className="row-label" scope="col" role="columnheader">Task</th>
          {matrixAgents.map((agent) => <th key={agentKey(agent)} scope="col" role="columnheader"><Configuration agent={agent} cost={table.summaries[agentKey(agent)].cost} tokens={table.summaries[agentKey(agent)].tokens} subscription={table.summaries[agentKey(agent)].subscription} /></th>)}</tr></thead>
          <tbody role="rowgroup">{matrixRows.filter(({ entries }) => entries.length).map(({ pillar, entries }) => <Fragment key={pillar}><tr className="pillar-band" role="row"><th scope="colgroup" colSpan={matrixAgents.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
            {entries.map((entry) => { const row = peers(matrixAgents.map((agent) => entry.cells[agentKey(agent)].score));
              return <tr role="row" key={entry.id} id={`eval-${entry.id}`}>
              <th scope="row" className="row-label" role="rowheader"><span className="eval-title">{data.evaluations[entry.id].title}</span><small>{entry.id}</small></th>
              {matrixAgents.map((agent) => { const aKey = agentKey(agent), cell = entry.cells[aKey];
                const agCell = pillar === "knowledge" ? agentKnowledgeByTask.get(entry.id)?.[aKey] : undefined;
                const outcome = pillar === "knowledge" ? knowledgeOutcome(cell, agCell) : "other";
                return <td key={aKey} role="cell"><span className="matrix-configuration" aria-hidden="true"><Configuration agent={agent} cost={cell.cost} tokens={cell.tokens} subscription={table.summaries[aKey].subscription} /></span>
                  {(() => {
                    const split = cellRefusalSplit(cell), refusal = refusalBullets(split), defensive = defensiveBullets(split);
                    if (cell.state === "na" || cell.score === null) return <span className="matrix-cell" data-empty title={[emptyTrialLabel(cell), ...cell.trials.map(trialHint)].join("\n")}>–</span>;
                    const missing = cell.missing;
                    const reroute = taskRerouteLines(cell);
                    const crowded = reroute && [missing > 0, refusal !== undefined, defensive !== undefined].filter(Boolean).length >= 2;
                    const baseHint = crowded ? `${taskHint(cell, row)}\n${sentences(reroute)}` : taskHint(cell, row);
                    const harnessLine = pillar === "knowledge" && agCell?.score !== null && agCell !== undefined
                      ? `\nWith ${harnessName(agent)}: ${percent(agCell.score)}${outcome === "recovered" ? " (recovered)" : outcome === "regressed" ? " (lower)" : ""}` : "";
                    return <div className="score-wrap"><Hint text={`${baseHint}${harnessLine}`}><button className="matrix-cell" {...tile(cell.score, row)}
                      aria-label={`${data.evaluations[entry.id].title}, ${agentLabel(agent)}. Task score ${percent(cell.score)}.${cell.missing ? ` ${unscored(cell.missing)}` : ""}${refusal ? ` ${sentences(refusal)}` : ""}${defensive ? ` ${sentences(defensive)}` : ""}${reroute ? ` ${sentences(reroute)}` : ""} Open details.`}
                      onClick={() => select({ evaluation: data.evaluations[entry.id], agent, mode: boardMode })}>
                      {percent(cell.score)}
                      {variant === "B" && outcome === "recovered" && <span className="matrix-recovered-dot" aria-hidden="true" />}
                    </button></Hint>
                      <CornerMarks missing={missing} refusal={refusal} defensive={defensive} reroute={crowded ? undefined : reroute} /></div>;
                  })()}</td>;
              })}
            </tr>; })}
          </Fragment>)}</tbody></table></div><div className="table-note">{matrixNote}</div></div>}
    </section>
    <noscript>Enable JavaScript to sort, filter, and open trial details.</noscript>
  </main>
    <Sheet open={selection !== null} onOpenChange={(open) => { if (!open) close(); }}>
      {selection && <SheetContent>
        <SheetTitle className="sr-only">Task and trial details</SheetTitle><SheetDescription className="sr-only">Scores, instructions, checks, costs and trajectories.</SheetDescription>
        <Detail selection={selection} data={data} onSelect={select} variant={variant} /></SheetContent>}
    </Sheet>
  </TooltipProvider>;
}
