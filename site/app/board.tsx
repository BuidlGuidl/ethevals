"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowDown, ArrowUp, Check, X, AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { agentLabel, harnessLabel, modelLabel, names, pillarClass, unwrapPrompt } from "../src/labels";
import { agentKey, pillarTaskCap, emptyTrialLabel, type BoardData, type Table, type DisplayEval as Eval, type EvalCell, type Pillar, type PillarRow, type Trial, type Agent } from "../src/board";
import { TopicFilters } from "../components/task-filters";
import { matrixFilters } from "../src/task-filters";
import { comparesModes, decodeSelection, encodeSelection, selectedRow, type Selection, type TrialMode } from "../src/selection";
import { ModelLabel } from "../components/model-label";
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
import { SkillsTabs } from "../components/skills-switch";
import { repo, runGuideUrl } from "../src/repo";
import { CopyPromptButton } from "../components/copy-prompt";
import { DetailStatus, useTaskDetail, type DetailState } from "../components/task-detail";
import { expandBoard } from "../src/payload";
import { checkKind } from "../src/scoring";
import { boardRerouteLines, isReroutedTrial, reroutedCount, taskRerouteLines, taskRerouteScope, trialRerouteSentence } from "../src/reroutes";
import {
  chipDeltaBadge, failedModelOnly, formatDelta, harnessName, knowledgeOutcome, knowledgeSubline, knowledgeTooltipLines,
  matchesKnowledgeFilter, upliftDelta, upliftTone, type KnowledgeFilter,
} from "../components/knowledge-uplift";

type Sort = "overall" | Pillar;

const knowledgeHeaderTooltip = [
  "All four pillars run each model with a harness.",
  "The +pp line shows harness uplift over Model only (no harness, no tools, no internet). Open any score to compare both.",
];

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
  return <button className="eval-list-row" onClick={() => onEval(evaluation)}>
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
function EvalList({ table, evaluations, agent, pillar, filter, onClear, onEval, modelOnlyKnowledge, outcomeFilter }: {
  table: Table; evaluations: BoardData["evaluations"]; agent: Agent; pillar?: Pillar;
  filter: StatusKind | null; onClear: () => void; onEval: (evaluation: Eval) => void;
  modelOnlyKnowledge: PillarRow; outcomeFilter: KnowledgeFilter;
}) {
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
            const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score));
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

// The drawer's view of a task's lazily loaded details: the instruction and each trial's checks.
type Loading = { state: DetailState; retry: () => void };

function TaskIntro({ evaluation, loading }: { evaluation: Eval; loading: Loading }) {
  return <>
    <p>{evaluation.description}</p>
    {loading.state === "ready" ? <details className="prompt-disclosure" open><summary>Instruction</summary><pre>{unwrapPrompt(evaluation.instruction)}</pre>
    </details> : <DetailStatus state={loading.state} what="the instruction" onRetry={loading.retry} />}
  </>;
}

function EvalView({ evaluation, trials, notRun, onRun, loading }: { evaluation: Eval; trials: Trial[]; notRun: number[]; onRun: (run: number) => void; loading: Loading }) {
  return <>
    <TaskIntro evaluation={evaluation} loading={loading} />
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
function KnowledgeView({ evaluation, agent, cells, rowPeers, onRun, loading }: {
  evaluation: Eval; agent: Agent; cells: { mode: TrialMode; cell: EvalCell | undefined }[];
  rowPeers: ReturnType<typeof peers>; onRun: (run: number, mode: TrialMode) => void; loading: Loading;
}) {
  const harness = harnessName(agent);
  const moCell = cells.find((c) => c.mode === "model-only")?.cell;
  const agCell = cells.find((c) => c.mode === "agent")?.cell;
  const outcome = knowledgeOutcome(moCell, agCell);
  const delta = upliftDelta(moCell?.score ?? null, agCell?.score ?? null);
  return <>
    <TaskIntro evaluation={evaluation} loading={loading} />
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

function RunView({ evaluation, trial, trials, onRun }: { evaluation: Eval; trial: Trial; trials: Trial[]; onRun: (run: number) => void }) {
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

export function Detail({ selection, data: page, onSelect }: {
  selection: Selection; data: BoardData; onSelect: (selection: Selection) => void;
}) {
  const { pillar, agent, mode, fromList, trialMode } = selection;
  const { data, ...loading } = useTaskDetail(page, selection.evaluation?.id);
  const evaluation = selection.evaluation && data.evaluations[selection.evaluation.id];
  const table = data.tables[mode], key = agentKey(agent), summary = table.summaries[key];
  const compare = evaluation ? comparesModes(mode, evaluation) : pillar !== undefined && comparesModes(mode, { pillar });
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
  return <TooltipProvider delayDuration={200}><div className="detail-body">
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
    {trial && evaluation ? loading.state === "ready" ? <RunView evaluation={evaluation} trial={trial} trials={trials} onRun={(run) => onSelect({ ...selection, run })} />
      : <DetailStatus state={loading.state} what="the checks" onRetry={loading.retry} /> :
      evaluation && compare ? <KnowledgeView evaluation={evaluation} agent={agent} cells={taskCells} rowPeers={taskPeers}
        onRun={(run, value) => onSelect({ ...selection, run, trialMode: value })} loading={loading} /> :
      evaluation ? <EvalView evaluation={evaluation} trials={trials} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onSelect({ ...selection, run })} loading={loading} /> :
      <EvalList table={table} evaluations={data.evaluations} agent={agent} pillar={pillar} filter={filter} onClear={clearFilters}
        onEval={(value) => onSelect({ ...selection, evaluation: value, fromList: true })}
        modelOnlyKnowledge={data.modelOnlyKnowledge} outcomeFilter={outcomeFilter} />}
  </div></TooltipProvider>;
}

const scoredTrials = (count: number) => `${count} scored ${count === 1 ? "trial" : "trials"}`;

export default function Board({ data }: { data: BoardData }) {
  const query = useQuery();
  const board = useMemo(() => expandBoard(data), [data]);
  return <Results data={board} query={query} />;
}

// The board shows one flat four-pillar table (Knowledge, Build, Act, Security). Older links with ?mode= or ?evals= open it too.
export function Results({ data: base, query }: { data: BoardData; query: URLSearchParams }) {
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
  const moKnowledgeByTask = new Map(data.modelOnlyKnowledge.evals.map((entry) => [entry.id, entry.cells]));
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

  return <TooltipProvider delayDuration={200}><main id="main" className="page results-page">
    {data.demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <header className="hero"><div className="hero-brand"><h1 id="hero-logo" aria-label="ETH Evals"><Logo id="hero-gradient" /></h1>
      <p className="hero-plate"><span><b>{data.counts.evals}</b> tasks</span><span><b>{data.counts.agents}</b> models</span><span><b>{data.counts.runs.toLocaleString("en")}</b> trials</span></p></div>
      <p className="hero-tag">The Open Benchmark for AI on Ethereum</p>
      <p className="hero-desc">Measuring how well models understand and operate on Ethereum, in practical environments with the harnesses builders use.</p>
      <p className="hero-desc hero-run-guide"><span>Run ETH Evals locally on your own agents or tasks using <a className="text-link underline underline-offset-4" href={runGuideUrl} target="_blank" rel="noreferrer">this guide</a>.</span><CopyPromptButton /></p>
    </header>
    <section id="leaderboard" className="results-section"><div className="section-head"><div><h2>Results</h2><p>How models understand, build, act, and audit on Ethereum.</p></div></div>
      <div className="toolbar">
        <SkillsTabs />
        {(hasSecurity || marks) && <div className="toolbar-end">{hasSecurity && <SecuritySwitch included={included} />}{marks && <MarkLegend trigger="toolbar" />}</div>}
      </div>
      {agents.length ? <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Leaderboard. Scroll horizontally for all columns.">
        <table className="leaderboard"><caption className="sr-only">Model scores, sorted by {sort.key} {sort.ascending ? "ascending" : "descending"}</caption>
          <colgroup><col className="model-col" />{columns.map(([key]) => <col key={key} className="score-col" />)}</colgroup>
          <thead><tr><th scope="col" className="row-label">Model<small>harness · effort</small></th>
            {columns.map(([key, name]) => {
              const sorter = <button className="sort-button" onClick={() => setSort({ key, ascending: sort.key === key ? !sort.ascending : false })}>{name}{sort.key === key && (sort.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button>;
              return <th key={key} scope="col" aria-sort={sort.key === key ? sort.ascending ? "ascending" : "descending" : "none"}>
                {key === "knowledge" ? <span className="col-head">{sorter}<InfoHint label="Knowledge" text={knowledgeHeaderTooltip} align="start" /></span> : sorter}
              </th>;
            })}</tr></thead><tbody>{agents.map((agent) => <tr key={agentKey(agent)}><th scope="row" className="row-label"><ModelLabel agent={agent} cost={table.summaries[agentKey(agent)].cost} tokens={table.summaries[agentKey(agent)].tokens} subscription={table.summaries[agentKey(agent)].subscription} /></th>
              {columns.map(([key]) => {
                const aKey = agentKey(agent);
                const summary = key === "overall" ? table.summaries[aKey] : table.pillars[key].cells[aKey];
                const split = scopeRefusalSplit(table, aKey, key);
                const ratio = key === "security" && summary.refused ? `${summary.refused}/${summary.total}` : undefined;
                const scoreVal = value(agent, key);
                const moKnow = key === "knowledge" ? data.modelOnlyKnowledge.cells[aKey]?.score ?? null : null;
                const subline = key === "knowledge" ? knowledgeSubline(moKnow, scoreVal) : undefined;
                const extraHint = key === "knowledge" ? knowledgeTooltipLines(moKnow, scoreVal) : undefined;
                return <td key={key}>
                  <Score score={scoreVal}
                    peers={columnPeers[key]} best={key === "overall" ? "Best overall" : `Best in ${names[key]}`}
                    label={`${key === "overall" ? "Overall" : names[key]}, ${agentLabel(agent)}`}
                    empty={key !== "overall" && table.pillars[key].cells[aKey].state === "empty" ? "No tasks yet" : summary.errors ? "No scored trials" : "No trials yet"}
                    missing={summary.missing}
                    onOpen={() => select({ agent, mode: boardMode, pillar: key === "overall" ? undefined : key })} refusal={refusalBullets(split, ratio ? summary.total : undefined)} defensive={defensiveBullets(split)} ratio={ratio}
                    reroute={boardRerouteLines(table, aKey, key)}
                    subline={subline} extraHint={extraHint} /></td>;
              })}
            </tr>)}</tbody></table></div></div> :
        <div className="empty"><h3>No trials yet</h3><p>No published results match the current tasks. Browse the task catalog below.</p></div>}
      <div className="leaderboard-foot">
        <div className="read-note" id="scoring">Overall weights each pillar by task count, up to {pillarTaskCap}. All four pillars run each model with a harness. In Knowledge, the +pp line shows harness uplift over Model only (no harness, no tools, no internet). {hasSecurity && included && "Turn off Include Security to exclude Security tasks for every model. "}Open any score for trials and trajectories. Green marks each column’s best scores. <Link className="text-link" href="/how-it-works/#hw-scoring">How scoring works →</Link></div>
        <Link className="text-link leaderboard-compare" href={included ? "/compare/" : "/compare/?security=0"}>Compare models →</Link>
      </div>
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
          {matrixAgents.map((agent) => <th key={agentKey(agent)} scope="col" role="columnheader"><ModelLabel agent={agent} cost={table.summaries[agentKey(agent)].cost} tokens={table.summaries[agentKey(agent)].tokens} subscription={table.summaries[agentKey(agent)].subscription} /></th>)}</tr></thead>
          <tbody role="rowgroup">{matrixRows.filter(({ entries }) => entries.length).map(({ pillar, entries }) => <Fragment key={pillar}><tr className="pillar-band" role="row"><th scope="colgroup" colSpan={matrixAgents.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
            {entries.map((entry) => { const row = peers(matrixAgents.map((agent) => entry.cells[agentKey(agent)].score));
              return <tr role="row" key={entry.id} id={`eval-${entry.id}`}>
              <th scope="row" className="row-label" role="rowheader"><span className="eval-title">{data.evaluations[entry.id].title}</span><small>{entry.id}</small></th>
              {matrixAgents.map((agent) => { const aKey = agentKey(agent), cell = entry.cells[aKey];
                const moCell = pillar === "knowledge" ? moKnowledgeByTask.get(entry.id)?.[aKey] : undefined;
                // Phones stack the cells as tiles, so CSS names each tile's model row, and what it spent, from these attributes.
                const spend = cell.cost === null || cell.tokens === null ? "–" : `${money(cell.cost)} · ${tokens(cell.tokens)} tok`;
                return <td key={aKey} role="cell" data-model={modelLabel(agent.model)}
                  data-harness={`${agent.harness ? harnessLabel(agent.harness) : "Model only"} · ${agent.effort ?? "provider default"} · ${spend}`}>
                  {(() => {
                    const split = cellRefusalSplit(cell), refusal = refusalBullets(split), defensive = defensiveBullets(split);
                    if (cell.state === "na" || cell.score === null) return <span className="matrix-cell" data-empty title={[emptyTrialLabel(cell), ...cell.trials.map(trialHint)].join("\n")}>–</span>;
                    const missing = cell.missing;
                    const reroute = taskRerouteLines(cell);
                    // A small matrix corner fits two icons cleanly.
                    const crowded = reroute && [missing > 0, refusal !== undefined, defensive !== undefined].filter(Boolean).length >= 2;
                    const baseHint = crowded ? `${taskHint(cell, row)}\n${sentences(reroute)}` : taskHint(cell, row);
                    const compareNote = pillar === "knowledge" && moCell?.score !== null && moCell !== undefined
                      ? knowledgeTooltipLines(moCell.score, cell.score)[0] : undefined;
                    return <div className="score-wrap"><Hint text={baseHint} extra={compareNote}><button className="matrix-cell" {...tile(cell.score, row)}
                      aria-label={`${data.evaluations[entry.id].title}, ${agentLabel(agent)}. Task score ${percent(cell.score)}.${compareNote ? ` ${compareNote}.` : ""}${cell.missing ? ` ${unscored(cell.missing)}` : ""}${refusal ? ` ${sentences(refusal)}` : ""}${defensive ? ` ${sentences(defensive)}` : ""}${reroute ? ` ${sentences(reroute)}` : ""} Open details.`}
                      onClick={() => select({ evaluation: data.evaluations[entry.id], agent, mode: boardMode })}>
                      {percent(cell.score)}
                    </button></Hint>
                      <CornerMarks missing={missing} refusal={refusal} defensive={defensive} reroute={crowded ? undefined : reroute} /></div>;
                  })()}</td>;
              })}
            </tr>; })}
          </Fragment>)}</tbody></table></div><div className="table-note">Task scores average trial scores. Knowledge rows show harness scores. Click any score to inspect trials.</div></div>}
    </section>
    <noscript>Enable JavaScript to sort, filter, and open trial details.</noscript>
  </main>
    <Sheet open={selection !== null} onOpenChange={(open) => { if (!open) close(); }}>
      {selection && <SheetContent>
        <SheetTitle className="sr-only">Task and trial details</SheetTitle><SheetDescription className="sr-only">Scores, instructions, checks, costs and trajectories.</SheetDescription>
        <Detail selection={selection} data={data} onSelect={select} /></SheetContent>}
    </Sheet>
  </TooltipProvider>;
}
