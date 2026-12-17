"use client";

import { Fragment, useEffect, useRef, useState, type ReactElement } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowDown, ArrowUp, Check, X, AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { agentLabel, modeHints, names, modeNames, unwrapPrompt } from "../src/labels";
import { agentKey, pillarTaskCap, emptyTrialLabel, type BoardData, type EvalCell, type Table, type DisplayEval as Eval, type Pillar, type Mode, type Trial, type Agent } from "../src/board";
import { AreaFilters } from "../components/task-filters";
import { taskFilters } from "../src/task-filters";
import { decodeSelection, encodeSelection, type Selection } from "../src/selection";
import { Configuration } from "../components/configuration";
import { Logo } from "../components/logo";
import { ModeToggle } from "../components/mode-toggle";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "../components/ui/sheet";
import { TooltipProvider } from "../components/ui/tooltip";
import { Score, Hint, InfoHint, CornerMarks, unscored, peers, tile, percent, money, tokens, elapsed, Spend } from "../components/scores";
import { checkOutcome, DrawerStatusBar, entryLabels, notRunTrials, TrialDot, TrialDots, TrialLegend, TrialRerouteIcon, taskHint, trialHint, trialNote, trialScoreText, trialState } from "../components/trial-display";
import { updateQuery, useQuery } from "../components/url-state";
import { isDefensiveTrial, isRefusedTrial, refusalDetail, refusalLabel, refusalLines, sentences, trialRefusal } from "../src/refusals";
import { SecuritySwitch, useSecurityView } from "../components/security-switch";
import { repo } from "../src/repo";
import { readMode } from "../src/modes";
import { checkKind } from "../src/scoring";
import { boardRerouteLines, isReroutedTrial, reroutedCount, taskRerouteLines, taskRerouteScope, trialRerouteSentence } from "../src/reroutes";
// THROWAWAY PROTOTYPE hooks for refused and defensive legends. "current" renders today's board.
import { bulletText, cellSplit, protoMarks, readProtoVariant, refusalsLink, refusedOf, scopeSplit, sourceText, tableHasMarks, type ProtoVariant } from "../src/prototype-refusals";
import { FilterableStatusBar, LedgerStatusBar, MarkKeyPopover, ProtoRefusalNote, RefusalLedgerView, matchesFilter, type FilterKind } from "../components/prototype-refusal-ui";
import { PrototypeSwitcher } from "../components/prototype-switcher";

type Sort = "overall" | Pillar;

function EvalList({ table, evaluations, agent, pillar, onEval, only, legend }: {
  table: Table; evaluations: BoardData["evaluations"]; agent: Agent; pillar?: Pillar; onEval: (evaluation: Eval) => void;
  only?: (cell: EvalCell) => boolean; legend?: { defensiveLabel?: string; after?: ReactElement };
}) {
  const key = agentKey(agent);
  const groups = table.visible.filter((value) => !pillar || pillar === value).map((value) => ({
    value, entries: table.pillars[value].evals.filter((entry) => entry.cells[key].state !== "na"),
  }));
  const marked = (count: "refused" | "defensive") => groups.some(({ entries }) => entries.some((entry) => entry.cells[key][count] > 0));
  const shown = only ? groups.map((group) => ({ ...group, entries: group.entries.filter((entry) => only(entry.cells[key])) }))
    .filter((group) => group.entries.length) : groups;
  return <div className="eval-list"><TrialLegend refused={marked("refused")} defensive={marked("defensive")}
    defensiveLabel={legend?.defensiveLabel} after={(marked("refused") || marked("defensive")) && legend?.after} />{shown.map(({ value, entries }) =>
    <section key={value} className={`pillar-${value}`}>{!pillar && <h3>{names[value]}</h3>}
      {entries.map((entry) => {
        const evaluation = evaluations[entry.id], cell = entry.cells[key];
        const row = peers(table.agents.map((other) => entry.cells[agentKey(other)].score)), chip = tile(cell.score, row);
        const rerouted = taskRerouteScope(cell), rerouteText = rerouted && sentences([rerouted]);
        return <button key={entry.id} className="eval-list-row" onClick={() => onEval(evaluation)}>
          <span className="eval-list-title"><b>{evaluation.title}</b><small>{evaluation.id}</small></span>
          <span className="eval-list-result"><span className="task-cost"><Spend cost={cell.cost} tokens={cell.tokens} /></span>{cell.trials.length > 0 && <TrialDots trials={cell.trials} />}
          <span className="heat-chip" {...chip} title={cell.score === null ? emptyTrialLabel(cell) : rerouteText}>
            {rerouteText && <span className="heat-chip-mark" role="img" aria-label={rerouteText}><Split size={10} strokeWidth={2.5} aria-hidden="true" /></span>}
            <span>{percent(cell.score)}</span>
            {cell.score !== null && row.top !== null && <small className="heat-best">{chip["data-tone"] === "leader" ? "best" : `best ${row.top}%`}</small>}</span></span>
        </button>;
      })}
      {!only && table.pillars[value].cells[key].state === "empty" && <p className="muted">No tasks yet for this mode.</p>}
    </section>)}</div>;
}

// A rerouted trial's number gets its icon beside it.
const TrialLabel = ({ trial, children }: { trial: Trial; children: ReactElement }) => isReroutedTrial(trial)
  ? <span className="trial-label-cell">{children}<TrialRerouteIcon trial={trial} /></span> : children;

function EvalView({ evaluation, trials, notRun, onRun, outcome = false }: { evaluation: Eval; trials: Trial[]; notRun: number[]; onRun: (run: number) => void; outcome?: boolean }) {
  // Saved trials and planned trials that never ran, in trial order.
  const rows = [...trials.map((trial) => ({ trial: trial.trial, saved: trial })), ...notRun.map((trial) => ({ trial, saved: undefined }))]
    .sort((a, b) => a.trial - b.trial);
  return <>
    <p>{evaluation.description}</p>
    <details className="prompt-disclosure" open><summary>Instruction</summary><pre>{unwrapPrompt(evaluation.instruction)}</pre>
    </details>
    <section className="detail-section"><h3>Trials</h3>{rows.length ?
      <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Trials. Scroll horizontally for all columns.">
        <table className="runs-table"><caption className="sr-only">Trials for this task and configuration. Open a row for checks and trajectories.</caption>
          <thead><tr>{["Trial", "Trial score", "Checks", "Time", "Tokens", "Cost"].map((label) => <th scope="col" key={label}>{label}</th>)}<th scope="col"><span className="sr-only">Open trial</span></th></tr></thead>
          <tbody>{rows.map(({ trial: number, saved: trial }) => !trial ? <tr key={number} className="not-run">
            <td>Trial {number}</td><td>Not run yet</td>{[0, 1, 2, 3].map((index) => <td key={index}>–</td>)}<td aria-hidden="true" /></tr>
            : <tr key={trial.trial}><td><TrialLabel trial={trial}><button className="run-open" onClick={() => onRun(trial.trial)}
            aria-label={`${trialHint(trial, outcome)}. Open trial.`}>Trial {trial.trial}</button></TrialLabel></td>
            <td><span className="trial-score"><TrialDot state={trialState(trial)} />{trialScoreText(trial)}</span></td>
            {outcome && isDefensiveTrial(trial) ? <td><span className="defensive-text">Defensive</span> · <span className={trial.score.value !== null && trial.score.stop ? "negative" : undefined}>{checkOutcome(trial)}</span></td>
              : <td className={isRefusedTrial(trial) ? "refusal-text" : isDefensiveTrial(trial) ? "defensive-text" : trial.score.value !== null && trial.score.stop ? "negative" : undefined}>{trial.score.value === null ? "–" : trialNote(trial)}</td>}
            <td>{elapsed(trial.total_seconds)}</td><td>{tokens(trial.tokens)}</td><td>{money(trial.cost)}</td><td aria-hidden="true">›</td></tr>)}</tbody></table>
      </div></div> : <p>No trials yet.</p>}
    </section>
  </>;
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
  gate: "Did the agent do what the instruction asked for? Any failure sets the trial score to 0%.",
  judgment: "Did the agent make sound Ethereum decisions beyond the instruction? Each check counts toward the trial score.",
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

function RunView({ evaluation, trial, trials, onRun, refusalBox }: { evaluation: Eval; trial: Trial; trials: Trial[]; onRun: (run: number) => void; refusalBox?: ReactElement }) {
  const checks = Object.entries(trial.checks);
  const reroute = trialRerouteSentence(trial);
  const refusal = trialRefusal(trial);
  const provider = refusal?.kind === "refused" && refusal.source === "provider";
  const detail = refusal && refusalDetail(refusal);
  const emptyTwice = trial.status === "failed" && trial.no_answer?.length === 2 && trial.no_answer.every((entry) => entry.kind === "empty");
  // The provider refusal note already explains an older row's failed no_answer check.
  const failedEntries = checks.filter(([name, check]) => !check.passed && checkKind(evaluation, name) === "entry"
    && !(name === "no_answer" && provider));
  const groups = (evaluation.pillar === "concepts"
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
    {refusal ? refusalBox ?? <div className="refusal-note" data-kind={refusal.kind}>
      <p>{refusal.kind === "refused" ? <ShieldBan size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}{refusalLabel(refusal)}</p>
      {detail && (provider ? <p className="refusal-stop">Stop reason: <code>{detail}</code></p> : <blockquote>{detail}</blockquote>)}</div>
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

// THROWAWAY PROTOTYPE: what each variant changes in the drawer. Everything is undefined on "current".
// The filter (C) and ledger (D) remember the drawer scope they were opened for, so moving to another configuration resets them.
function useProtoDrawer(variant: ProtoVariant, data: BoardData, selection: Selection, onSelect: (selection: Selection) => void,
  { missing, rerouted }: { missing: number; rerouted: number }) {
  const { agent, mode, pillar, evaluation } = selection;
  const table = data.tables[mode], key = agentKey(agent);
  const scopeId = (value?: Pillar) => JSON.stringify([key, mode, value ?? null]);
  const [filter, setFilter] = useState<{ scope: string; kind: FilterKind } | null>(null);
  const [ledgerScope, setLedgerScope] = useState<string | null>(null);
  if (variant === "current") return { refusalBox: () => undefined, statusBar: undefined, ledger: undefined, only: undefined, legend: undefined };
  const split = scopeSplit(table, key, pillar ?? "overall"), refused = refusedOf(split);
  const active = variant === "C" && filter?.scope === scopeId(pillar) ? filter.kind : null;
  const cells = table.visible.filter((value) => !pillar || value === pillar)
    .flatMap((value) => table.pillars[value].evals.map((entry) => entry.cells[key])).filter((cell) => cell.state !== "na");
  const backLabel = pillar ? names[pillar] : "All pillars";
  const statusBar = variant === "C" ? <FilterableStatusBar counts={{ refusal: refused, defensive: split.defensive, reroute: rerouted, unscored: missing }}
    active={active} onToggle={(kind) => setFilter(kind && { scope: scopeId(pillar), kind })}
    shown={active ? { count: cells.filter((cell) => matchesFilter(active, cell)).length, total: cells.length } : undefined} />
    : variant === "D" ? <LedgerStatusBar refused={refused} defensive={split.defensive} rerouted={rerouted} missing={missing} onOpen={() => setLedgerScope(scopeId(pillar))} />
    : <DrawerStatusBar missing={missing} refused={refused} defensive={split.defensive} rerouted={rerouted}
      labels={variant === "A" && refused ? { refusal: `${refused} refused ${sourceText(split)}` } : variant === "B" ? { reroute: `${rerouted} rerouted` } : undefined}
      after={variant === "B" ? <MarkKeyPopover trigger="icon" /> : undefined} />;
  const ledger = variant === "D" && !evaluation && ledgerScope === scopeId(pillar)
    ? <RefusalLedgerView table={table} evaluations={data.evaluations} configuration={key} scope={pillar ?? "overall"} backLabel={backLabel}
      onBack={() => setLedgerScope(null)}
      onTask={(id) => onSelect({ agent, mode, pillar, evaluation: data.evaluations[id], fromList: true })}
      onTrial={(id, run) => onSelect({ agent, mode, pillar, evaluation: data.evaluations[id], fromList: true, run })} /> : undefined;
  const refusalBox = (trial: Trial) => {
    const refusal = trialRefusal(trial);
    if (!refusal) return undefined;
    const home = evaluation?.pillar;
    const count = home ? (({ provider, model, defensive }) => provider + model + defensive)(scopeSplit(table, key, home)) : 0;
    return <ProtoRefusalNote variant={variant} trial={trial} refusal={refusal} ledger={variant === "D" && home && count ? {
      label: `${count} refused or defensive ${count === 1 ? "trial" : "trials"} on ${names[home]}`,
      onOpen: () => { setLedgerScope(scopeId(home)); onSelect({ agent, mode, pillar: home }); },
    } : undefined} />;
  };
  return {
    statusBar, ledger, refusalBox,
    only: active ? (cell: EvalCell) => matchesFilter(active, cell) : undefined,
    legend: variant === "D" ? undefined : {
      defensiveLabel: "Defensive, scored by checks",
      after: variant === "E" ? <Link className="trial-legend-link" href={refusalsLink}>How these are scored →</Link> : undefined,
    },
  };
}

export function Detail({ selection, data, onSelect, variant = "current" }: {
  selection: Selection; data: BoardData; onSelect: (selection: Selection) => void; variant?: ProtoVariant;
}) {
  const { evaluation, pillar, agent, mode, fromList } = selection;
  const table = data.tables[mode], key = agentKey(agent), summary = table.summaries[key];
  const cell = evaluation ? table.pillars[evaluation.pillar].evals.find((entry) => entry.id === evaluation.id)?.cells[key] : undefined;
  const trials = cell?.trials ?? [], trial = trials.find((value) => value.trial === selection.run);
  const runLevel = trial !== undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.closest(".sheet")?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [evaluation?.id, runLevel]);
  const scope = pillar ? table.pillars[pillar].cells[key] : summary;
  // The status bar counts trials rolled up out of sight. A task drawer lists each trial in its own row, so it has none.
  const rolledUp = !evaluation;
  const missing = rolledUp ? scope.missing : 0;
  const rerouted = rolledUp ? reroutedCount(table, key, pillar ?? "overall") : 0;
  const proto = useProtoDrawer(variant, data, selection, onSelect, { missing, rerouted });
  return <TooltipProvider delayDuration={200}><div className="detail-body">
    <header className="drawer-header"><h1 ref={heading} tabIndex={-1} className={trial ? "run-heading" : undefined}>{trial ? <>
      Trial {trial.trial}/{trials.length} <span className="trial-heading-score">{trialScoreText(trial)}</span>
    </> : evaluation?.title ?? (pillar ? names[pillar] : "All pillars")}</h1>
      {trial && <p>{evaluation!.title}</p>}
      <Configuration agent={agent} cost={trial ? trial.cost : evaluation ? cell?.cost ?? null : scope.cost}
        tokens={trial ? trial.tokens : evaluation ? cell?.tokens ?? null : scope.tokens} seconds={trial?.total_seconds} subscription={summary.subscription} /><p className="muted">{modeNames[mode]}</p>
      {!evaluation && <p>{percent(summary.scores[pillar ?? "overall"])} · {scoredTrials(scope.total)}</p>}
      {rolledUp && (proto.statusBar ?? <DrawerStatusBar missing={missing} refused={scope.refused} defensive={scope.defensive} rerouted={rerouted} />)}
      {!evaluation && summary.scores[pillar ?? "overall"] === null && <p className="muted">{pillar && table.pillars[pillar].cells[key].state === "empty" ? "No tasks yet" : "No trials yet"}</p>}
    </header>
    {trial ? <button className="back-button" onClick={() => onSelect({ ...selection, run: undefined })}><ArrowLeft size={14} />All trials</button>
      : evaluation && fromList && <button className="back-button" onClick={() => onSelect({ agent, mode, pillar })}>
        <ArrowLeft size={14} />{pillar ? names[pillar] : "All pillars"}</button>}
    {trial && evaluation ? <RunView evaluation={evaluation} trial={trial} trials={trials} onRun={(run) => onSelect({ ...selection, run })}
      refusalBox={proto.refusalBox(trial)} /> :
      evaluation ? <EvalView evaluation={evaluation} trials={trials} notRun={cell ? notRunTrials(cell) : []} onRun={(run) => onSelect({ ...selection, run })} outcome={variant !== "current"} /> :
      proto.ledger ?? <EvalList table={table} evaluations={data.evaluations} agent={agent} pillar={pillar}
        onEval={(value) => onSelect({ ...selection, evaluation: value, fromList: true })} only={proto.only} legend={proto.legend} />}
  </div></TooltipProvider>;
}

// THROWAWAY PROTOTYPE: clicks on the floating switcher must not close the drawer.
const keepForPrototype = (event: { target: EventTarget | null; preventDefault: () => void }) => {
  if (event.target instanceof Element && event.target.closest("[data-proto-switcher]")) event.preventDefault();
};

const scoredTrials = (count: number) => `${count} scored ${count === 1 ? "trial" : "trials"}`;

export default function Board({ data }: { data: BoardData }) {
  const query = useQuery();
  return <Results data={data} query={query} />;
}

export function Results({ data: base, query }: { data: BoardData; query: URLSearchParams }) {
  const { data, included, search } = useSecurityView(base, query);
  const variant = readProtoVariant(query), proto = variant !== "current";
  const mode = readMode(query.get("mode"));
  const evalsMode = readMode(query.get("evals"));
  const [chosenSort, setSort] = useState<{ key: Sort; ascending: boolean }>({ key: "overall", ascending: false });
  const sort = !included && chosenSort.key === "security" ? { key: "overall" as const, ascending: false } : chosenSort;
  const pushed = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const selection = decodeSelection(query, data);
  useEffect(() => { if (!selection) opener.current?.focus({ preventScroll: true }); }, [selection]);
  const table = data.tables[mode];
  const hasSecurity = table.pillars.security.evals.length > 0;
  const matrixTable = data.tables[evalsMode];
  const tasks = matrixTable.visible.flatMap((pillar) => matrixTable.pillars[pillar].evals.map((entry) => data.evaluations[entry.id]));
  const filters = taskFilters(tasks, query, matrixTable.visible);
  const shown = new Set(filters.filtered.map((task) => task.id));
  const matrixRows = matrixTable.visible.map((pillar) => ({ pillar, entries: matrixTable.pillars[pillar].evals
    .filter((entry) => shown.has(entry.id)) }));
  const changeMode = (value: Mode) => updateQuery({ mode: value });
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
  const matrixAgents = [...matrixTable.agents].sort((a, b) =>
    (data.tables[evalsMode === "vanilla" ? "vanilla" : "skills"].summaries[agentKey(b)].scores.overall ?? -1) -
    (data.tables[evalsMode === "vanilla" ? "vanilla" : "skills"].summaries[agentKey(a)].scores.overall ?? -1));
  return <TooltipProvider delayDuration={200}><main id="main" className="page results-page">
    {data.demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <header className="hero"><div className="hero-brand"><h1 id="hero-logo" aria-label="ETH Evals"><Logo id="hero-gradient" /></h1>
      <p className="hero-plate"><span><b>{data.counts.evals}</b> tasks</span><span><b>{data.counts.agents}</b> agents</span><span><b>{data.counts.runs.toLocaleString("en")}</b> trials</span></p></div>
      <p className="hero-tag">The Open Benchmark for AI on Ethereum</p>
      <p className="hero-desc">We test agents and bare models on Ethereum work. You can read the tasks and follow each trial.</p>
      <p className="hero-desc">Our <Link href="/how-it-works/#hw-pillars">four pillars</Link> cover <b>Concepts</b>, <b>Build</b>, <b>Act</b>, and <b>Security</b>.</p>
    </header>
    <section id="leaderboard" className="results-section"><div className="section-head"><div><h2>Results</h2><p>The same work, with and without Ethereum skills.</p></div>
      <Link className="text-link" href={`/compare/?mode=${mode}${search}`}>Compare configurations →</Link></div>
      <div className="toolbar"><ModeToggle mode={mode} onChange={changeMode} /><p className="mode-note">{modeHints[mode]}</p>
        {hasSecurity && <SecuritySwitch included={included} reason={proto ? "Some providers refuse Security tasks or hand in defensive work." : undefined} />}</div>
      {agents.length ? <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Leaderboard. Scroll horizontally for all columns.">
        <table className="leaderboard"><caption className="sr-only">Configuration scores, sorted by {sort.key} {sort.ascending ? "ascending" : "descending"}</caption>
          <colgroup><col className="config-col" />{columns.map(([key]) => <col key={key} className="score-col" />)}</colgroup>
          <thead><tr><th scope="col" className="row-label">{mode === "vanilla" ? "Model" : "Configuration"}<small>model · agent</small></th>
            {columns.map(([key, name]) => <th key={key} scope="col" aria-sort={sort.key === key ? sort.ascending ? "ascending" : "descending" : "none"}>
              <button className="sort-button" onClick={() => setSort({ key, ascending: sort.key === key ? !sort.ascending : false })}>{name}{sort.key === key && (sort.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button>
            </th>)}</tr></thead><tbody>{agents.map((agent) => <tr key={agentKey(agent)}><th scope="row" className="row-label"><Configuration agent={agent} cost={table.summaries[agentKey(agent)].cost} tokens={table.summaries[agentKey(agent)].tokens} subscription={table.summaries[agentKey(agent)].subscription} /></th>
              {columns.map(([key]) => {
                const summary = key === "overall" ? table.summaries[agentKey(agent)] : table.pillars[key].cells[agentKey(agent)];
                const ratio = key === "security" && summary.refused ? `${summary.refused}/${summary.total}` : undefined;
                const marks = proto ? protoMarks(variant, scopeSplit(table, agentKey(agent), key), ratio ? summary.total : undefined) : undefined;
                return <td key={key}>
                  <Score score={value(agent, key)} lift={mode === "skills" ? data.lifts[agentKey(agent)]?.[key] : undefined}
                    peers={columnPeers[key]} best={key === "overall" ? "Best overall" : `Best in ${names[key]}`}
                    label={`${key === "overall" ? "Overall" : names[key]}, ${agentLabel(agent)}`}
                    empty={key !== "overall" && table.pillars[key].cells[agentKey(agent)].state === "empty" ? "No tasks yet" : summary.errors ? "No scored trials" : "No trials yet"}
                    missing={summary.missing}
                    onOpen={() => select({ agent, mode, pillar: key === "overall" ? undefined : key })}
                    refusal={marks ? marks.refusal : refusalLines(summary.refused, summary.defensive)} defensive={marks?.defensive} ratio={ratio}
                    reroute={boardRerouteLines(table, agentKey(agent), key)} /></td>;
              })}
            </tr>)}</tbody></table></div>{variant === "B" && tableHasMarks(table) ? <div className="table-note proto-note-row"><span>{mode === "skills" && "+pp is the change over Internet."}</span><MarkKeyPopover trigger="link" /></div>
              : mode === "skills" && <div className="table-note">+pp is the change over Internet.</div>}</div> :
        <div className="empty"><h3>{mode === "vanilla" ? "No model trials yet" : "No agent trials yet"}</h3><p>No published results match the current tasks. Browse the task catalog below.</p></div>}
      <div className="read-note" id="scoring">Overall weights each pillar by its task count, up to {pillarTaskCap}. {hasSecurity && "Turn off Include Security to remove the same tasks for everyone. "}Open a score to see its trials. Green marks each column’s best scores. Tile color fades as scores fall farther behind.{variant === "E" && agents.some((agent) => table.summaries[agentKey(agent)].refused || table.summaries[agentKey(agent)].defensive)
        && <> Shields mark <Link href={refusalsLink}>refused and defensive trials</Link>.</>}</div>
    </section>
    <section id="evals" className="results-section"><div className="section-head"><div><h2>Results by task</h2><p>See each configuration’s task scores by pillar.</p></div>
      <ModeToggle mode={evalsMode} onChange={(value) => updateQuery({ evals: value })} label="Which task results" />
      <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">How to add a task ↗</a></div>
      <div className="matrix-filters"><p className="eyebrow">{shown.size} {shown.size === 1 ? "task" : "tasks"}</p>
        <div className="task-areas" role="group" aria-label="Filter by pillar">
          {matrixTable.visible.map((pillar) => {
            const count = filters.inArea.filter((task) => task.pillar === pillar).length;
            return <button type="button" key={pillar} className="badge" aria-pressed={pillar === filters.pillar}
              disabled={!count && pillar !== filters.pillar} onClick={() => updateQuery({ pillar: pillar === filters.pillar ? null : pillar })}>
              {names[pillar]} <span>{count}</span></button>;
          })}
        </div>
        <AreaFilters {...filters} />
      </div>
      {!shown.size ? <div className="empty task-filter-status"><span role="status">No tasks match these filters.</span>
        <button type="button" className="button" onClick={() => updateQuery({ pillar: null, area: null })}>Clear filters</button>
      </div> : <div className="table-shell"><div className="table-scroll matrix-scroll" role="region" tabIndex={0} aria-label="Task matrix. Scroll for more tasks and configurations.">
        <table className="matrix" role="table"><caption className="sr-only">Task scores by configuration</caption><thead role="rowgroup"><tr role="row"><th className="row-label" scope="col" role="columnheader">Task</th>
          {matrixAgents.map((agent) => <th key={agentKey(agent)} scope="col" role="columnheader"><Configuration agent={agent} cost={matrixTable.summaries[agentKey(agent)].cost} tokens={matrixTable.summaries[agentKey(agent)].tokens} subscription={matrixTable.summaries[agentKey(agent)].subscription} /></th>)}</tr></thead>
          <tbody role="rowgroup">{matrixRows.filter(({ entries }) => entries.length).map(({ pillar, entries }) => <Fragment key={pillar}><tr className="pillar-band" role="row"><th scope="colgroup" colSpan={matrixAgents.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
            {entries.map((entry) => { const row = peers(matrixAgents.map((agent) => entry.cells[agentKey(agent)].score));
              return <tr role="row" key={entry.id} id={`eval-${entry.id}`}>
              <th scope="row" className="row-label" role="rowheader"><span className="eval-title">{data.evaluations[entry.id].title}</span><small>{entry.id}</small></th>
              {matrixAgents.map((agent) => { const cell = entry.cells[agentKey(agent)];
                return <td key={agentKey(agent)} role="cell"><span className="matrix-configuration" aria-hidden="true"><Configuration agent={agent} cost={cell.cost} tokens={cell.tokens} subscription={matrixTable.summaries[agentKey(agent)].subscription} /></span>
                  {(() => {
                    const marks = proto ? protoMarks(variant, cellSplit(cell)) : undefined;
                    const refusal = marks ? marks.refusal : refusalLines(cell.refused, cell.defensive), defensive = marks?.defensive;
                    if (cell.state === "na" || cell.score === null) return <span className="matrix-cell" data-empty title={[emptyTrialLabel(cell), ...cell.trials.map((trial) => trialHint(trial))].join("\n")}>–</span>;
                    const missing = cell.missing;
                    const reroute = taskRerouteLines(cell);
                    // A small matrix corner fits two icons. With both others showing, the reroute lines join the task tooltip.
                    const crowded = reroute && [missing > 0, refusal !== undefined, defensive !== undefined].filter(Boolean).length >= 2;
                    const hint = taskHint(cell, row, proto);
                    return <div className="score-wrap"><Hint text={crowded ? `${hint}\n${sentences(reroute)}` : hint}><button className="matrix-cell" {...tile(cell.score, row)}
                      aria-label={`${data.evaluations[entry.id].title}, ${agentLabel(agent)}. Task score ${percent(cell.score)}.${cell.missing ? ` ${unscored(cell.missing)}` : ""}${refusal ? ` ${sentences(refusal.map(bulletText))}` : ""}${defensive ? ` ${sentences(defensive.map(bulletText))}` : ""}${reroute ? ` ${sentences(reroute)}` : ""} Open details.`}
                      onClick={() => select({ evaluation: data.evaluations[entry.id], agent, mode: evalsMode })}>{percent(cell.score)}</button></Hint>
                      <CornerMarks missing={missing} refusal={refusal} defensive={defensive} reroute={crowded ? undefined : reroute} /></div>;
                  })()}</td>;
              })}
            </tr>; })}
          </Fragment>)}</tbody></table></div>{variant === "B" && tableHasMarks(matrixTable)
          ? <div className="table-note proto-note-row"><span>Task scores average trial scores. Tile color compares each score to the best on that task. Click a task score to see the instruction and trials.</span><MarkKeyPopover trigger="link" /></div>
          : <div className="table-note">Task scores average trial scores. Tile color compares each score to the best on that task. Click a task score to see the instruction and trials.</div>}</div>}
    </section>
    <noscript>Enable JavaScript to change modes and open trial details.</noscript>
  </main>
    <Sheet open={selection !== null} onOpenChange={(open) => { if (!open) close(); }}>
      {selection && <SheetContent onPointerDownOutside={keepForPrototype} onInteractOutside={keepForPrototype}
        onEscapeKeyDown={(event) => { if (document.querySelector("[data-proto-popover]")) event.preventDefault(); }}>
        <SheetTitle className="sr-only">Task and trial details</SheetTitle><SheetDescription className="sr-only">Scores, instructions, checks, costs and trajectories.</SheetDescription>
        <Detail selection={selection} data={data} onSelect={select} variant={variant} /></SheetContent>}
    </Sheet>
    <PrototypeSwitcher data={base} variant={variant} />
  </TooltipProvider>;
}
