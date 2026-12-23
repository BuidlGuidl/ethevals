"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ArrowLeft, Check, X, AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { names, pillarClass, unwrapPrompt } from "../src/labels";
import { agentKey, emptyTrialLabel, type BoardData, type Table, type DisplayEval as Eval, type EvalCell, type Pillar, type PillarRow, type Trial, type Agent } from "../src/board";
import { comparesModes, decodeSelection, encodeSelection, linkMayOpen, selectedRow, trialForKey, type Selection, type TrialMode } from "../src/selection";
import { ModelLabel } from "../components/model-label";
import { Logo } from "../components/logo";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "../components/ui/sheet";
import { TooltipProvider } from "../components/ui/tooltip";
import { InfoHint, peers, tile, percent, money, tokens, elapsed, Spend } from "../components/scores";
import { DrawerStatusBar, checkOutcome, entryLabels, notRunTrials, TrialDot, TrialDots, TrialLegend, TrialRerouteIcon, trialHint, trialNote, trialScoreText, trialState } from "../components/trial-display";
import { filterDrawerTasks, type StatusKind } from "../src/marks";
import { refusalMeaning } from "../components/mark-legend";
import { onDrawerEntry, updateQuery, useQueryParam, useQuerySlice } from "../components/url-state";
import { isDefensiveTrial, isRefusedTrial, refusalDetail, refusalLabel, refusalReason, sentences, trialRefusal } from "../src/refusals";
import { useSecurityView } from "../components/security-switch";
import { LeaderboardSection } from "../components/leaderboard";
import { TaskMatrixSection } from "../components/task-matrix";
import { runGuideUrl } from "../src/repo";
import { CopyPromptButton } from "../components/copy-prompt";
import { useBoard, type LoadedBoard } from "../components/board-file";
import type { FileState } from "../components/data-file";
import { FileProblem, FileStatus } from "../components/file-status";
import { prefetchHandlers, useTaskDetail } from "../components/task-detail";
import type { BoardShell } from "../src/standings";
import { checkKind } from "../src/scoring";
import { isReroutedTrial, reroutedCount, taskRerouteScope, trialRerouteSentence } from "../src/reroutes";
import {
  chipDeltaBadge, failedModelOnly, formatDelta, harnessName, knowledgeOutcome, knowledgeTooltipLines,
  matchesKnowledgeFilter, upliftDelta, upliftTone, type KnowledgeFilter,
} from "../components/knowledge-uplift";

const harnessUpliftTooltip = "Score change when the model runs in its harness (with shell, tools, internet access, web search, and loop), compared to Model only.";

function UniformEvalRow({ evaluation, cell, row, onEval, deltaBadge, extraTitle }: {
  evaluation: Eval; cell: EvalCell; row: ReturnType<typeof peers>;
  onEval: (evaluation: Eval) => void;
  deltaBadge?: { text: string; tone: "up" | "down" };
  extraTitle?: string;
}) {
  const chip = tile(cell.score, row);
  const rerouted = taskRerouteScope(cell), rerouteText = rerouted && sentences([rerouted]);
  const titleParts = [cell.score === null ? emptyTrialLabel(cell) : undefined, extraTitle, rerouteText].filter(Boolean);
  return <button className="eval-list-row" {...prefetchHandlers(cell.detailPath)} onClick={() => onEval(evaluation)}>
    <span className="eval-list-title"><b>{evaluation.title}</b><small>{evaluation.id}</small></span>
    <span className="eval-list-result">
      <span className="task-cost"><Spend cost={cell.cost} tokens={cell.tokens} /></span>
      {cell.trials.length > 0 && <TrialDots trials={cell.trials} />}
      <span className={deltaBadge ? "heat-chip heat-chip-has-delta" : "heat-chip"} {...chip} title={titleParts.length ? titleParts.join(" · ") : undefined}>
        {rerouteText && <span className={deltaBadge ? "heat-chip-mark heat-chip-mark-left" : "heat-chip-mark"} role="img" aria-label={rerouteText}><Split size={10} strokeWidth={2.5} aria-hidden="true" /></span>}
        {deltaBadge && <span className="heat-chip-delta" data-tone={deltaBadge.tone} aria-hidden="true">{deltaBadge.text}</span>}
        <span>{percent(cell.score)}</span>
        {cell.score !== null && row.top !== null && <small className="heat-best">{chip["data-tone"] === "leader" ? "best" : `best ${row.top}%`}</small>}
      </span>
    </span>
  </button>;
}

// Uniform native task list across Knowledge, Build, Act, Security, and Overall.
function EvalList({ data, table, agent, pillar, filter, onClear, onEval, outcomeFilter }: {
  data: BoardData; table: Table; agent: Agent; pillar?: Pillar;
  filter: StatusKind | null; onClear: () => void; onEval: (evaluation: Eval) => void; outcomeFilter: KnowledgeFilter;
}) {
  const { evaluations, modelOnlyKnowledge } = data;
  const keys = table.agents.map(agentKey);
  const key = agentKey(agent), scope = pillar ? table.pillars[pillar].cells[key] : table.summaries[key];
  const { groups, total } = filterDrawerTasks(table, key, pillar, filter);
  const moById = new Map(modelOnlyKnowledge.evals.map((item) => [item.id, item.cells[key]]));
  const visibleGroups = groups.map(({ value, entries }) => ({
    value,
    entries: value === "knowledge" && pillar === "knowledge" && outcomeFilter !== "all"
      ? entries.filter((entry) => matchesKnowledgeFilter(outcomeFilter, moById.get(entry.id), entry.cells[key]))
      : entries,
  }));
  const shown = visibleGroups.reduce((sum, group) => sum + group.entries.length, 0);

  return <div className="eval-list">
    {filter && <p className="flex items-center justify-between text-[11px] text-muted tabular-nums mb-3">
      <span>{shown} of {total} tasks</span><button type="button" className="text-link" onClick={onClear}>Clear filter</button></p>}
    <TrialLegend refused={scope.refused > 0} defensive={scope.defensive > 0} />
    {visibleGroups.map(({ value, entries: shownEntries }) => <section key={value} className={pillarClass(value)}>
        {!pillar && <h3>{names[value]}</h3>}
        {shownEntries.length === 0 && value === "knowledge" && pillar === "knowledge" && outcomeFilter !== "all"
          ? <p className="muted px-3 py-4 text-xs">No questions in this group.</p>
          : shownEntries.map((entry) => {
            const evaluation = evaluations[entry.id], cell = entry.cells[key];
            const row = peers(keys.map((other) => entry.cells[other].score));
            const moCell = value === "knowledge" ? moById.get(entry.id) : undefined;
            const deltaBadge = value === "knowledge" ? chipDeltaBadge(moCell, cell) : undefined;
            const extraTitle = value === "knowledge" && moCell?.score !== null && moCell !== undefined
              ? knowledgeTooltipLines(moCell.score, cell.score)[0] : undefined;
            return <UniformEvalRow key={entry.id} evaluation={evaluation} cell={cell} row={row} onEval={onEval}
              deltaBadge={deltaBadge} extraTitle={extraTitle} />;
          })}
        {!filter && table.pillars[value].cells[key].state === "empty" && <p className="muted">No tasks yet.</p>}
      </section>)}
  </div>;
}

// A rerouted trial's number gets its icon beside it.
const TrialLabel = ({ trial, children }: { trial: Trial; children: ReactElement }) => isReroutedTrial(trial)
  ? <span className="trial-label-cell">{children}<TrialRerouteIcon trial={trial} /></span> : children;

// The drawer's view of the trial details that load on demand: each trial's checks.
type Loading = { state: FileState; retry: () => void };

function TaskIntro({ evaluation }: { evaluation: Eval }) {
  return <><p>{evaluation.description}</p>
    <details className="prompt-disclosure" open><summary>Instruction</summary><pre>{unwrapPrompt(evaluation.instruction)}</pre></details></>;
}

function EvalView({ evaluation, trials, notRun, onRun }: { evaluation: Eval; trials: Trial[]; notRun: number[]; onRun: (run: number) => void }) {
  return <>
    <TaskIntro evaluation={evaluation} />
    <section className="detail-section"><h3>Trials</h3><TrialsTable trials={trials} notRun={notRun} onRun={onRun} /></section>
  </>;
}

// Knowledge pillar drawer header: harness score, Harness uplift ⓘ, Model only baseline, and outcome filter pills.
function KnowledgeUpliftHeader({ agent, modelOnly, withHarness, moRow, agEvals, agentKeyStr, activeFilter, onFilter }: {
  agent: Agent; modelOnly: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  withHarness: Pick<EvalCell, "score" | "total" | "cost" | "tokens"> | undefined;
  moRow: PillarRow; agEvals: PillarRow["evals"]; agentKeyStr: string;
  activeFilter: KnowledgeFilter; onFilter: (value: KnowledgeFilter) => void;
}) {
  const delta = upliftDelta(modelOnly?.score ?? null, withHarness?.score ?? null);
  const harness = harnessName(agent);
  const moById = new Map(moRow.evals.map((item) => [item.id, item.cells[agentKeyStr]]));
  const counts = { uplifted: 0, regressed: 0, failedModelOnly: 0, missed: 0, passed: 0 };
  for (const entry of agEvals) {
    const moCell = moById.get(entry.id);
    if (failedModelOnly(moCell)) counts.failedModelOnly++;
    const kind = knowledgeOutcome(moCell, entry.cells[agentKeyStr]);
    if (kind === "uplifted" || kind === "regressed" || kind === "missed" || kind === "passed") counts[kind]++;
  }
  const filters: { id: KnowledgeFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: agEvals.length },
    ...(counts.uplifted ? [{ id: "uplifted" as const, label: "Uplifted", count: counts.uplifted }] : []),
    ...(counts.regressed ? [{ id: "regressed" as const, label: "Regressed", count: counts.regressed }] : []),
    ...(counts.failedModelOnly ? [{ id: "failed-model-only" as const, label: "Failed in Model only", count: counts.failedModelOnly }] : []),
    ...(counts.missed ? [{ id: "missed" as const, label: "Missed in both", count: counts.missed }] : []),
    ...(counts.passed ? [{ id: "passed" as const, label: "Passed in both", count: counts.passed }] : []),
  ];
  return <div className="uplift-header-stack">
    <div className="uplift-banner" role="group" aria-label="Harness and model-only summary">
      <div className="uplift-side">
        <span className="eyebrow">With {harness} <span className="knowledge-chip-note">· counts in Overall</span></span>
        <b>{percent(withHarness?.score ?? null)}</b>
        <small><Spend cost={withHarness?.cost ?? null} tokens={withHarness?.tokens ?? null} /></small>
      </div>
      <div className="uplift-bridge">
        <span className="uplift-delta-pill" data-tone={upliftTone(delta)}>
          {formatDelta(delta)}
        </span>
        <span className="uplift-bridge-label">Harness uplift <InfoHint label="Harness uplift" text={harnessUpliftTooltip} /></span>
      </div>
      <div className="uplift-side uplift-side-end">
        <span className="eyebrow">Model only</span>
        <b>{percent(modelOnly?.score ?? null)}</b>
        <small><Spend cost={modelOnly?.cost ?? null} tokens={modelOnly?.tokens ?? null} /></small>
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

// A Knowledge task's trials in both modes: With <Harness> first, then Model only.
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
            {!isModelOnly
              ? <span className="heat-pill" {...tile(cell?.score ?? null, rowPeers)}>{percent(cell?.score ?? null)}</span>
              : <span className="harness-pill" data-outcome={outcome}>{percent(cell?.score ?? null)}</span>}
            {!isModelOnly && delta !== null && delta !== 0 && <span className="uplift-outcome-badge" data-outcome={outcome}>
              {delta > 0 ? `Uplifted ${formatDelta(delta)}` : `Regressed ${formatDelta(delta)}`}
            </span>}
          </div>
          <span className="mode-section-meta">
            {isModelOnly && <span className="muted">no harness, no tools, no internet · </span>}
            <Spend cost={cell?.cost ?? null} tokens={cell?.tokens ?? null} />
          </span>
        </div>
        <TrialsTable trials={cell?.trials ?? []} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onRun(run, mode)} label={`${heading} trials`} />
      </section>;
    })}
  </>;
}

// Phones hide the Time, Tokens, and Cost columns, so the known ones sit under the trial's number there.
function TrialSpend({ trial }: { trial: Trial }) {
  const parts = [trial.total_seconds !== null && elapsed(trial.total_seconds), trial.tokens !== null && `${tokens(trial.tokens)} tok`,
    trial.cost !== null && money(trial.cost)].filter((part) => part !== false);
  return parts.length ? <small className="run-mobile-meta">{parts.map((part, index) => <span key={index}>{index > 0 && "· "}{part}</span>)}</small> : null;
}

function TrialsTable({ trials, notRun, onRun, label = "Trials" }: { trials: Trial[]; notRun: number[]; onRun: (run: number) => void; label?: string }) {
  const rows = [...trials.map((trial) => ({ trial: trial.trial, saved: trial })), ...notRun.map((trial) => ({ trial, saved: undefined }))]
    .sort((a, b) => a.trial - b.trial);
  return rows.length ?
      <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label={`${label}. Scroll horizontally for all columns.`}>
        <table className="runs-table"><caption className="sr-only">Trials for this task and model. Open a row for checks and trajectories.</caption>
          <thead><tr>{["Trial", "Trial score", "Checks", "Time", "Tokens", "Cost"].map((label) => <th scope="col" key={label}>{label}</th>)}<th scope="col"><span className="sr-only">Open trial</span></th></tr></thead>
          <tbody>{rows.map(({ trial: number, saved: trial }) => !trial ? <tr key={number} className="not-run">
            <td>Trial {number}</td><td>Not run yet</td>{[0, 1, 2, 3].map((index) => <td key={index}>–</td>)}<td aria-hidden="true" /></tr>
            : <tr key={trial.trial}><td><TrialLabel trial={trial}><button className="run-open" onClick={() => onRun(trial.trial)}
            aria-label={`${trialHint(trial)}. Open trial.`}>Trial {trial.trial}</button></TrialLabel><TrialSpend trial={trial} /></td>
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

type Checks = [string, NonNullable<Trial["checks"]>[string]][];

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

const Skeleton = ({ width }: { width: string }) => <span className="skeleton" style={{ width }} />;

// Holds the place of a trial's checks while they load. The page already knows how many there are, how many passed,
// and which entry check stopped the score.
function ChecksSkeleton({ score, refused }: { score: Extract<Trial["score"], { value: number }>; refused: boolean }) {
  const entry = score.stop?.kind === "entry" ? score.stop.name : undefined;
  const rows = score.total || (entry || refused ? 0 : 1);
  return <>
    <p className="sr-only" role="status">Loading the checks…</p>
    {(entry || rows > 0) && <div className="verifier-verdict" aria-hidden="true">
      {entry && <p className="entry-check"><X size={16} className="negative" /><b>{entryLabels[entry]}</b><small><Skeleton width="160px" /></small></p>}
      {rows > 0 && <div className="check-group"><h3>Checks <span>{score.total > 0 && `${score.passed}/${score.total}`}</span></h3>
        <ul className="checks">{Array.from({ length: rows }, (_, index) => <li key={index}><Skeleton width="16px" />
          <div><code><Skeleton width="180px" /></code><p><Skeleton width="80%" /></p></div></li>)}</ul></div>}
    </div>}
  </>;
}

// The page carries the trial's score, labels, and payment source, so they show at once. The rest waits for `loading`.
function RunView({ evaluation, trial, trials, onRun, loading }: { evaluation: Eval; trial: Trial; trials: Trial[]; onRun: (run: number) => void; loading: Loading }) {
  const ready = loading.state === "ready";
  const checks = Object.entries(trial.checks ?? {});
  const reroute = trialRerouteSentence(trial);
  const refusal = trialRefusal(trial);
  const provider = refusal?.kind === "refused" && refusal.source === "provider";
  const reason = refusal && refusalReason(refusal);
  const detail = refusal && refusalDetail(refusal);
  const emptyTwice = trial.status === "failed" && trial.no_answer?.length === 2 && trial.no_answer.every((entry) => entry.kind === "empty");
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
    <div className="run-switcher" role="group" aria-label="Trials" aria-keyshortcuts="ArrowLeft ArrowRight">{trials.map((run) => <button key={run.trial}
      aria-pressed={run.trial === trial.trial} aria-label={trialHint(run)} onClick={() => onRun(run.trial)}>
      Trial {run.trial}<TrialRerouteIcon trial={run} interactive={false} /> <TrialDot state={trialState(run)} /></button>)}</div>
    {score.value === null ? <p className="trial-error">
      <AlertTriangle size={14} aria-hidden="true" />This trial ended in an error, so it is left out of the score.
    </p> : trial.issue && <p className="issue">{trial.error_kind ?? trial.limit?.type ?? "Trial"}: {trial.issue}</p>}
    {refusal ? <div className="refusal-note" data-kind={refusal.kind}>
      <div className="refusal-note-head"><span>{refusal.kind === "refused" ? <ShieldBan size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}{refusalLabel(refusal)}</span>
        <InfoHint label={refusalLabel(refusal)} text={refusalMeaning(refusal)} align="end" /></div>
      {loading.state === "loading" && !provider ? <p className="refusal-reason" aria-hidden="true"><Skeleton width="70%" /></p>
        : reason && <p className="refusal-reason">{reason}</p>}
      {detail && (provider ? <p className="refusal-stop">Stop reason: <code>{detail}</code></p>
        : <figure className="refusal-quote"><figcaption className="refusal-quote-label">Model said</figcaption><blockquote>“{detail}”</blockquote></figure>)}</div>
      : emptyTwice && <p className="negative">Empty reply</p>}
    {trial.limit && <p className="caution">{trial.limit.type} limit: {trial.limit.limit}{trial.limit.reason ? ` · ${trial.limit.reason}` : ""}</p>}
    {reroute && <p className="reroute-note"><Split size={14} aria-hidden="true" />{reroute}</p>}
    {loading.state === "failed" || loading.state === "stale" ? <FileProblem state={loading.state} what="the checks" onRetry={loading.retry} />
      : !ready && score.value !== null && <ChecksSkeleton score={score} refused={refusal !== undefined} />}
    {ready && score.value !== null && <div className="verifier-verdict">
      {failedEntries.map(([name, check]) => <p key={name} className="entry-check"><X size={16} className="negative" aria-hidden="true" />
        <b>{entryLabels[name]}</b><small>{check.reason}</small></p>)}
      {groups.map((group) => <CheckGroup key={`${trial.trial}-${group.kind}`} {...group} />)}
      {!failedEntries.length && !groups.length && !refusal && <p className="muted">No checks counted.</p>}
    </div>}
    <p className="muted">{trial.paid_by === "free" ? "No model spend" : `Paid by ${trial.paid_by === "plan" ? "subscription" : "API key"}`} · Cost at API prices</p>
    {loading.state === "loading" ? <div className="trajectory-links" aria-hidden="true"><span className="button"><Skeleton width="200px" /></span></div>
      : !ready ? null : trial.trajectoryUrl ? <div className="trajectory-links"><a className="button" href={trial.trajectoryUrl} target="_blank" rel="noreferrer">{trial.trajectoryUrl.startsWith("https://hub.harborframework.com/jobs/") ? "Open full trial on Harbor Hub ↗" : "Open trajectory ↗"}</a></div> : <p className="muted">Trajectory not published.</p>}
  </>;
}

export function Detail({ selection, data: page, onSelect, open }: {
  selection: Selection; data: BoardData; onSelect: (selection: Selection) => void; open?: boolean;
}) {
  const { pillar, agent, mode, fromList, trialMode } = selection;
  const { data, ...loading } = useTaskDetail(page, { mode, key: agentKey(agent), id: selection.evaluation?.id }, { open, view: `${trialMode}#${selection.run}` });
  const evaluation = selection.evaluation && data.evaluations[selection.evaluation.id];
  const table = data.tables[mode], key = agentKey(agent), summary = table.summaries[key];
  const compare = evaluation ? comparesModes(mode, evaluation) : pillar !== undefined && comparesModes(mode, { pillar });
  const cell = evaluation ? selectedRow(data, mode, evaluation, trialMode)?.cells[key] : undefined;
  const trials = cell?.trials ?? [], trial = trials.find((value) => value.trial === selection.run);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.closest(".sheet")?.scrollTo({ top: 0 });
    // A reader going through the trial switcher stays in it, on the trial they moved to.
    const switcher = document.activeElement?.closest(".run-switcher");
    (switcher?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? heading.current)?.focus({ preventScroll: true });
  }, [evaluation?.id, selection.run, selection.trialMode]);
  const scope = pillar ? table.pillars[pillar].cells[key] : summary;
  const taskCells = evaluation && compare
    ? (["agent", "model-only"] as const).map((value) => ({ mode: value, cell: selectedRow(data, mode, evaluation, value)?.cells[key] })) : [];
  const moKnowledgeCell = data.modelOnlyKnowledge.cells[key];
  const agKnowledgeCell = table.pillars.knowledge.cells[key];
  const rolledUp = !evaluation;
  const missing = rolledUp ? scope.missing : 0;
  const rerouted = rolledUp ? reroutedCount(table, key, pillar ?? "overall") : 0;
  // A status bar filter belongs to one model row, mode and pillar. Changing any of them clears it.
  const filterScope = `${key}|${mode}|${pillar ?? "overall"}`;
  const [filterState, setFilterState] = useState<{ scope: string; kind: StatusKind | null }>({ scope: filterScope, kind: null });
  if (filterState.scope !== filterScope) setFilterState({ scope: filterScope, kind: null });
  const filter = filterState.scope === filterScope ? filterState.kind : null;
  const toggleFilter = (kind: StatusKind | null) => setFilterState({ scope: filterScope, kind });

  const [outcomeState, setOutcomeState] = useState<{ scope: string; outcome: KnowledgeFilter }>({ scope: filterScope, outcome: "all" });
  if (outcomeState.scope !== filterScope) setOutcomeState({ scope: filterScope, outcome: "all" });
  const outcomeFilter = outcomeState.scope === filterScope ? outcomeState.outcome : "all";
  const clearFilters = () => {
    setFilterState({ scope: filterScope, kind: null });
    setOutcomeState({ scope: filterScope, outcome: "all" });
  };
  const statusKnowledgeEvals = compare && !evaluation
    ? (filterDrawerTasks(table, key, "knowledge", filter).groups[0]?.entries ?? []) : [];

  const taskRow = evaluation && compare ? selectedRow(data, mode, evaluation, "agent") : undefined;
  const taskPeers = peers(taskRow ? table.agents.map((other) => taskRow.cells[agentKey(other)].score) : []);
  const spent = trial ? { cost: trial.cost, tokens: trial.tokens }
    : evaluation ? { cost: cell?.cost ?? null, tokens: cell?.tokens ?? null } : { cost: scope.cost, tokens: scope.tokens };
  const headerAgent = trial && compare && trialMode === "model-only" ? { ...agent, harness: null } : agent;
  const headerSubscription = trial ? trial.paid_by === "plan" : summary.subscription;
  const noTrials = compare
    ? moKnowledgeCell.score === null && agKnowledgeCell.score === null
    : summary.scores[pillar ?? "overall"] === null;
  return <div className="detail-body">
    <header className="drawer-header"><h1 ref={heading} tabIndex={-1} className={trial ? "run-heading" : undefined}>{trial ? <>
      Trial {trial.trial}/{trials.length} <span className="trial-heading-score">{trialScoreText(trial)}</span>
    </> : evaluation?.title ?? (pillar ? names[pillar] : "All pillars")}</h1>
      {trial && <p>{evaluation!.title}</p>}
      <ModelLabel agent={headerAgent} cost={spent.cost} tokens={spent.tokens} seconds={trial?.total_seconds} subscription={headerSubscription} showSpend={!(compare && !trial)} />
      {!evaluation && (compare
        ? <KnowledgeUpliftHeader agent={agent} modelOnly={moKnowledgeCell} withHarness={agKnowledgeCell}
            moRow={data.modelOnlyKnowledge} agEvals={statusKnowledgeEvals} agentKeyStr={key}
            activeFilter={outcomeFilter} onFilter={(outcome) => setOutcomeState({ scope: filterScope, outcome })} />
        : <p className="drawer-score-line"><b>{percent(summary.scores[pillar ?? "overall"])}</b>{!pillar && <> · {scoredTrials(scope.total)}</>}</p>)}
      {rolledUp && <DrawerStatusBar missing={missing} refused={scope.refused} defensive={scope.defensive} rerouted={rerouted}
        active={filter} onToggle={toggleFilter} />}
      {!evaluation && noTrials && <p className="muted">{pillar && table.pillars[pillar].cells[key].state === "empty" ? "No tasks yet" : "No trials yet"}</p>}
    </header>
    {trial ? <button className="back-button" onClick={() => onSelect({ ...selection, run: undefined, trialMode: undefined })}><ArrowLeft size={14} />All trials</button>
      : evaluation && fromList && <button className="back-button" onClick={() => onSelect({ agent, mode, pillar })}>
        <ArrowLeft size={14} />{pillar ? names[pillar] : "All pillars"}</button>}
    {trial && evaluation ? <RunView evaluation={evaluation} trial={trial} trials={trials} onRun={(run) => onSelect({ ...selection, run })} loading={loading} /> :
      evaluation && compare ? <KnowledgeView evaluation={evaluation} agent={agent} cells={taskCells} rowPeers={taskPeers}
        onRun={(run, value) => onSelect({ ...selection, run, trialMode: value })} /> :
      evaluation ? <EvalView evaluation={evaluation} trials={trials} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onSelect({ ...selection, run })} /> :
      <EvalList data={data} table={table} agent={agent} pillar={pillar} filter={filter} onClear={clearFilters}
        onEval={(value) => onSelect({ ...selection, evaluation: value, fromList: true })}
        outcomeFilter={outcomeFilter} />}
  </div>;
}

const scoredTrials = (count: number) => `${count} scored ${count === 1 ? "trial" : "trials"}`;

export default function Board({ data }: { data: BoardData | BoardShell }) {
  // The drawer reads its own key, so opening it or moving through it renders nothing else.
  return <Results data={data} query={useQuerySlice("security", "pillar", "topic")} />;
}

// Opens and closes the drawer through the URL, and remembers what opened it. `opens` says whether a link opens it.
function useDrawer(opens: (query: URLSearchParams) => boolean) {
  const opener = useRef<HTMLElement | null>(null);
  // Set from Close until the browser has gone back, so a second key press cannot go back twice.
  const leaving = useRef(false);
  // Listeners run in the order they were added. A layout effect adds this one before the drawer's own, which renders the
  // drawer and takes the focus.
  useLayoutEffect(() => {
    const moved = () => {
      leaving.current = false;
      // Forward opens the drawer again. Focus is still on the page then, usually on the score that opened it before.
      const active = document.activeElement;
      if (!opener.current && active !== document.body && new URLSearchParams(window.location.search).has("d")) opener.current = active as HTMLElement | null;
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  const select = useCallback((value: Selection) => {
    if (leaving.current) return;
    const query = new URLSearchParams(window.location.search);
    const opening = !opens(query);
    if (opening) opener.current = document.activeElement as HTMLElement | null;
    updateQuery({ d: encodeSelection(value) }, opening);
  }, [opens]);
  const close = useCallback(() => {
    if (leaving.current) return;
    // The board gave the drawer a history entry of its own, so Close goes back instead of leaving it behind.
    if (onDrawerEntry()) { leaving.current = true; window.history.back(); }
    else updateQuery({ d: null });
  }, []);
  // `landed` is false when the drawer closed by itself, before it had anything to show. The reader keeps their place then.
  const restoreFocus = useCallback((event: Event, landed: boolean) => {
    event.preventDefault();
    // A shared link has no opener, and a filter can remove it.
    const target = opener.current?.isConnected && opener.current !== document.body ? opener.current
      : landed ? document.getElementById("leaderboard") : null;
    opener.current = null;
    target?.focus({ preventScroll: true });
  }, []);
  return { select, close, restoreFocus };
}

function DetailSheet({ loaded: { state, retry }, data, opens, onSelect, onClose, onClosed }: {
  loaded: LoadedBoard; data: BoardData | undefined; opens: (query: URLSearchParams) => boolean;
  onSelect: (selection: Selection) => void; onClose: () => void; onClosed: (event: Event, landed: boolean) => void;
}) {
  const d = useQueryParam("d");
  const selection = useMemo(() => d === null || !data ? null : decodeSelection(new URLSearchParams({ d }), data), [d, data]);
  // A shared link, or a score opened early, opens the drawer before the board's file is here to fill it.
  const waiting = d !== null && !data && opens(new URLSearchParams({ d })), open = selection !== null || waiting;
  // The drawer keeps showing its last selection while it slides out.
  const [shown, setShown] = useState(selection);
  if (selection && selection !== shown) setShown(selection);
  const switchTrial = (event: KeyboardEvent) => {
    if (!data || !selection?.evaluation || selection.run === undefined) return;
    const trials = selectedRow(data, selection.mode, selection.evaluation, selection.trialMode)?.cells[agentKey(selection.agent)].trials ?? [];
    const run = trialForKey(event.nativeEvent, trials, selection.run);
    if (run === undefined) return;
    event.preventDefault();
    onSelect({ ...selection, run });
  };
  return <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <SheetContent inert={!open} onKeyDown={switchTrial} onCloseAutoFocus={(event) => onClosed(event, shown !== null || d === null)}>
      <SheetTitle className="sr-only">Task and trial details</SheetTitle><SheetDescription className="sr-only">Scores, instructions, checks, costs and trajectories.</SheetDescription>
      {shown && data ? <Detail selection={shown} data={data} onSelect={(value) => { if (selection) onSelect(value); }} open={selection !== null} />
        : <FileStatus state={state} what="the task scores" onRetry={retry} />}</SheetContent>
  </Sheet>;
}

// The board shows one flat four-pillar table (Knowledge, Build, Act, Security). Older links with ?mode= or ?evals= open it too.
export function Results({ data: source, query }: { data: BoardData | BoardShell; query: URLSearchParams }) {
  const loaded = useBoard(source), { demo, counts, standings, topics } = loaded.shell;
  const { data, included } = useSecurityView(loaded.board, query);
  // Before the board loads, the page can only rule out a link to a mode, model, or pillar that it lacks.
  const opens = useCallback((link: URLSearchParams) => data ? decodeSelection(link, data) !== null : linkMayOpen(link, loaded.shell, included),
    [data, loaded.shell, included]);
  const { select, close, restoreFocus } = useDrawer(opens);
  return <TooltipProvider delayDuration={200}><main id="main" className="page results-page">
    {demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <header className="hero"><div className="hero-brand"><h1 id="hero-logo" aria-label="ETH Evals"><Logo id="hero-gradient" /></h1>
      <p className="hero-plate"><span><b>{counts.evals}</b> tasks</span><span><b>{counts.agents}</b> models</span><span><b>{counts.runs.toLocaleString("en")}</b> trials</span></p></div>
      <p className="hero-tag">The Open Benchmark for AI on Ethereum</p>
      <p className="hero-desc">Measuring how well models understand and operate on Ethereum, in practical environments with the harnesses builders use.</p>
      <p className="hero-desc hero-run-guide"><span>Run ETH Evals locally on your own agents or tasks using <a className="text-link underline underline-offset-4" href={runGuideUrl} target="_blank" rel="noreferrer">this guide</a>.</span><CopyPromptButton /></p>
    </header>
    <LeaderboardSection standings={standings} included={included} onSelect={select} />
    <TaskMatrixSection topics={topics} included={included} data={data} state={loaded.state} onRetry={loaded.retry} query={query} onSelect={select} />
    <noscript>Enable JavaScript to sort, filter, and see each task’s scores and trials.</noscript>
  </main>
    <DetailSheet loaded={loaded} data={data} opens={opens} onSelect={select} onClose={close} onClosed={restoreFocus} />
  </TooltipProvider>;
}
