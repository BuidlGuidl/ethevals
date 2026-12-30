"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, Check, Minus, X } from "lucide-react";
import { agentKey, pillarTaskCap, type BoardData, type DisplayEval, type EvalCell, type Trial } from "../src/board";
import { names, pillarClass } from "../src/labels";
import { cellAt } from "../src/payload";
import { trialRefusal } from "../src/refusals";
import { trialRerouteSentence } from "../src/reroutes";
import { checkKind } from "../src/scoring";
import { decodeSelection, type Selection } from "../src/selection";
import { averageChange, outcomes, pairedTasks, skillsPair, type Outcome, type PairedTask, type SkillsShell } from "../src/skills";
import type { FileState } from "./data-file";
import { FileProblem, FileStatus } from "./file-status";
import { formatDelta, upliftDelta, upliftTone } from "./knowledge-uplift";
import { ModelLabel } from "./model-label";
import { InfoHint, Spend, elapsed, money, percent, tokens } from "./scores";
import { averagePercent, signedTenths } from "./skills-scorecard";
import { prefetchHandlers, useTaskDetail } from "./task-detail";
import { TrialDot, TrialDots, TrialLegend, trialNote, trialScoreText, trialState } from "./trial-display";
import { RefusalNote, Skeleton, TaskIntro, TrialSpend, checkGroups } from "./trial-parts";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";
import { useQueryParam } from "./url-state";

type TaskSelection = Selection & { evaluation: DisplayEval };
// A drawer link opens one model on Overall, a pillar, or a task. It has the form of the board's links, in the Skills mode.
export function skillsSelection(query: URLSearchParams, data: BoardData): Selection | null {
  const selection = decodeSelection(query, data);
  return selection?.mode === "skills" && (!selection.pillar || data.tables.skills.pillars[selection.pillar].evals.length > 0) ? selection : null;
}

const scopeName = ({ pillar }: Selection) => pillar ? names[pillar] : "Overall";

// One trial of either mode, in the order the drawer lists them: Agent, then Agent + Skills.
type Side = { mode: "Agent" | "Agent + Skills"; trial: Trial };
const shortMode = { Agent: "Agent", "Agent + Skills": "+ Skills" };
const sideName = ({ mode, trial }: Side) => `${mode}, trial ${trial.trial}`;

function Trials({ sides, ready }: { sides: Side[]; ready: boolean }) {
  return <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Trials. Scroll horizontally for all columns.">
    <table className="runs-table skills-runs"><caption className="sr-only">Trials in both modes. Each row links its trajectory.</caption>
      <thead><tr>{["Trial", "Trial score", "Checks", "Time", "Tokens", "Cost", "Trajectory"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{sides.map((side) => {
        const { mode, trial } = side, link = trial.trajectoryUrl;
        return <tr key={sideName(side)} className={link ? undefined : "not-run"}><td>{shortMode[mode]} · {trial.trial}<TrialSpend trial={trial} /></td>
          <td><span className="trial-score"><TrialDot state={trialState(trial)} />{trialScoreText(trial)}</span></td>
          <td className={trial.score.value !== null && trial.score.stop ? "negative" : undefined}>{trialNote(trial)}</td>
          <td>{elapsed(trial.total_seconds)}</td><td>{tokens(trial.tokens)}</td><td>{money(trial.cost)}</td>
          <td>{link ? <a className="run-open" href={link} target="_blank" rel="noreferrer" aria-label={`${sideName(side)}: open trajectory`}>Open ↗</a>
            : ready ? "–" : <Skeleton width="48px" />}</td></tr>;
      })}</tbody></table></div></div>;
}

function Mark({ side, passed }: { side: Side; passed: boolean | undefined }) {
  const label = `${sideName(side)}: ${passed === undefined ? "no result" : passed ? "passed" : "failed"}`;
  return <span className={passed === undefined ? "muted" : passed ? "positive" : "negative"} role="img" aria-label={label}>
    {passed === undefined ? <Minus size={14} /> : passed ? <Check size={16} /> : <X size={16} />}</span>;
}

// The share of a mode's trials that passed a check, so a missing trial does not read as a change.
function passRate(sides: Side[], mode: Side["mode"], name: string) {
  const results = sides.filter((side) => side.mode === mode).flatMap(({ trial }) => trial.checks?.[name] ?? []);
  return results.length ? results.filter((check) => check.passed).length / results.length : null;
}

function Checks({ evaluation, sides }: { evaluation: DisplayEval; sides: Side[] }) {
  const all = [...new Set(sides.flatMap(({ trial }) => Object.keys(trial.checks ?? {})))].map((name) => {
    const before = passRate(sides, "Agent", name), after = passRate(sides, "Agent + Skills", name);
    return { name, kind: checkKind(evaluation, name), changed: before !== null && after !== null && before !== after };
  });
  // Entry checks stay out of the count, so they show only when one stopped a trial's score.
  const entries = all.filter(({ name, kind }) => kind === "entry" && sides.some(({ trial }) => trial.checks?.[name]?.passed === false));
  const groups = [{ kind: "entry", label: "Entry checks", note: "Did the model hand in something to check? A failure sets the trial score to 0%.", checks: entries },
    ...checkGroups(evaluation).map((group) => ({ ...group, checks: all.filter(({ kind }) => kind === group.kind) }))].filter(({ checks }) => checks.length);
  const byMode = (["Agent", "Agent + Skills"] as const).map((mode) => [mode, sides.filter((side) => side.mode === mode)] as const);
  const only = groups.length === 1 && groups[0].checks.length === 1;
  if (!groups.length) return <p className="muted">No checks counted.</p>;
  return <div className="verifier-verdict skills-checks" data-many={sides.length > 4} style={{ "--trials": sides.length } as CSSProperties}>
    <div className="skills-check-head" aria-hidden="true">
      <span />{byMode.map(([mode, own]) => <b key={mode} style={{ gridColumn: `span ${own.length}` }}>{shortMode[mode]}</b>)}
      <small>Trial</small>{sides.map((side) => <small key={sideName(side)}>{side.trial.trial}</small>)}</div>
    {groups.map(({ label, note, checks }) => <section key={label} className="check-group">
      <h3>{label}{note && <span><InfoHint label={label} text={note} align="end" /></span>}</h3>
      {[...checks.filter(({ changed }) => changed), ...checks.filter(({ changed }) => !changed)].map(({ name, changed }) =>
        <details key={name} className="skills-check" data-changed={changed} open={only}>
          <summary><code>{name}{changed && <span className="sr-only"> (changed with skills)</span>}</code>{sides.map((side) => <Mark key={sideName(side)} side={side} passed={side.trial.checks?.[name]?.passed} />)}</summary>
          <div className="skills-reasons">{byMode.map(([mode, own]) => <ul key={mode} className="checks">{own.map((side) => {
            const check = side.trial.checks?.[name];
            return <li key={sideName(side)}><Mark side={side} passed={check?.passed} /><div><b>{sideName(side)}</b><p>{check?.reason ?? "No result."}</p></div></li>;
          })}</ul>)}</div>
        </details>)}
    </section>)}
  </div>;
}

const outcomeNames: Record<Outcome, string> = { gained: "Gained", dropped: "Dropped", unchanged: "Unchanged" };
// The board's colors for the same outcomes.
const outcomeColors: Partial<Record<Outcome, string>> = { gained: "uplifted", dropped: "regressed" };

function TaskRow({ evaluation, task, onOpen }: { evaluation: DisplayEval; task: PairedTask; onOpen: () => void }) {
  const side = (mode: keyof typeof shortMode, { cost, tokens: count, score, trials }: EvalCell) => <>
    <span>{shortMode[mode]}</span><span><Spend cost={cost} tokens={count} /></span><TrialDots trials={trials} /><b>{percent(score)}</b></>;
  return <button type="button" className="eval-list-row" data-task={task.id} {...prefetchHandlers(task.skills.detailPath)} onClick={onOpen}>
    <span className="eval-list-title"><b>{evaluation.title}</b><small>{evaluation.id}</small></span>
    <span className="skills-row-sides">{side("Agent", task.agent)}{side("Agent + Skills", task.skills)}</span>
    <span className="uplift-delta-pill" data-tone={upliftTone(task.delta)}>{formatDelta(task.delta)}</span>
  </button>;
}

// One model on a pillar or Overall: both modes' totals, then every task behind them.
export function SkillsScope({ selection, shell, data, filter, onFilter, onTask }: {
  selection: Selection; shell: SkillsShell; data: BoardData; filter: Outcome | undefined; onFilter: (outcome: Outcome | undefined) => void; onTask: (selection: Selection) => void;
}) {
  const { agent, pillar } = selection, { agent: before, skills: after } = skillsPair(shell, agent, pillar);
  const groups = pairedTasks(data, agent, pillar), all = groups.flatMap(({ tasks }) => tasks);
  const delta = before.score === null || after.score === null ? null : averageChange(before.score, after.score);
  const hint = [`The change from Agent to Agent + Skills across ${all.length === 1 ? "this task" : `these ${all.length} tasks`}, with ${before.scored + before.errors} trials in each mode.`,
    ...pillar ? [] : [`Overall weights each pillar by task count, up to ${pillarTaskCap}.`]];
  const pills = outcomes.map((outcome) => ({ outcome, count: all.filter((task) => task.outcome === outcome).length })).filter(({ count }) => count);
  return <><header className="drawer-header"><h1 tabIndex={-1}>{scopeName(selection)}</h1>
    <ModelLabel agent={agent} cost={null} tokens={null} subscription={false} showSpend={false} />
    <div className="uplift-header-stack"><div className="uplift-banner" role="group" aria-label="Agent and Agent + Skills scores">
      <div className="uplift-side"><span className="eyebrow">Agent</span><b>{averagePercent(before.score)}</b><small><Spend cost={before.cost} tokens={before.tokens} /></small></div>
      <div className="uplift-bridge"><span className="uplift-delta-pill" data-tone={upliftTone(delta)}>{delta === null ? "–" : `${signedTenths(delta)}pp`}</span>
        <span className="uplift-bridge-label">Skills uplift <InfoHint label="Skills uplift" text={hint} /></span></div>
      <div className="uplift-side uplift-side-end"><span className="eyebrow">Agent + Skills</span><b>{averagePercent(after.score)}</b><small><Spend cost={after.cost} tokens={after.tokens} /></small></div>
    </div>
      <div className="uplift-filters" role="group" aria-label="Filter tasks by change">
        <button type="button" aria-pressed={!filter} onClick={() => onFilter(undefined)}>All <span>{all.length}</span></button>
        {pills.map(({ outcome, count }) => <button type="button" key={outcome} data-outcome={outcomeColors[outcome]} aria-pressed={filter === outcome}
          onClick={() => onFilter(outcome)}>{outcomeNames[outcome]} <span>{count}</span></button>)}</div>
    </div></header>
    <div className="eval-list"><TrialLegend refused={before.provider + before.model + after.provider + after.model > 0} defensive={before.defensive + after.defensive > 0} />
      {groups.map((group) => ({ ...group, tasks: group.tasks.filter((task) => !filter || task.outcome === filter) })).filter(({ tasks }) => tasks.length)
        .map(({ pillar: value, tasks }) => <section key={value} className={pillarClass(value)}>{!pillar && <h3>{names[value]}</h3>}
          {tasks.map((task) => <TaskRow key={task.id} evaluation={data.evaluations[task.id]} task={task}
            onOpen={() => onTask({ ...selection, evaluation: data.evaluations[task.id], fromList: true })} />)}</section>)}</div>
  </>;
}

type Steps = { onTask: (selection: Selection) => void; onBack: (selection: Selection) => void };

export function SkillsDetail({ selection, shell, data, open, onTask, onBack }: { selection: Selection; shell: SkillsShell; data: BoardData; open?: boolean } & Steps) {
  const { agent, pillar, evaluation, fromList } = selection, key = agentKey(agent), id = evaluation?.id;
  // The filter belongs to one model and pillar. It stays while the reader opens a task and comes back.
  const scope = `${key}|${pillar ?? "overall"}`;
  const [filter, setFilter] = useState<{ scope: string; outcome?: Outcome }>({ scope });
  const body = useRef<HTMLDivElement>(null), last = useRef<string>(undefined);
  useEffect(() => {
    const left = last.current;
    last.current = id;
    // Coming back from a task puts the reader on its row again. Any other view starts at its top.
    const row = id === undefined && left !== undefined ? body.current?.querySelector<HTMLElement>(`[data-task="${left}"]`) : undefined;
    if (!row) body.current?.closest(".sheet")?.scrollTo({ top: 0 });
    row?.scrollIntoView({ block: "center" });
    (row ?? body.current?.querySelector("h1"))?.focus({ preventScroll: true });
  }, [id, scope]);
  return <div ref={body} className="detail-body">{evaluation
    ? <SkillsTask selection={{ ...selection, evaluation }} data={data} open={open} onBack={fromList && (() => onBack({ agent, mode: "skills", pillar }))} />
    : <SkillsScope selection={selection} shell={shell} data={data} filter={filter.scope === scope ? filter.outcome : undefined}
      onFilter={(outcome) => setFilter({ scope, outcome })} onTask={onTask} />}</div>;
}

function SkillsTask({ selection, data: page, open, onBack }: { selection: TaskSelection; data: BoardData; open?: boolean; onBack?: () => void }) {
  const { agent, evaluation } = selection;
  const key = agentKey(agent), id = evaluation.id;
  // One file holds both modes' details, so the second call finds it loaded.
  const agentSide = useTaskDetail(page, { mode: "agent", key, id }, { open }), both = useTaskDetail(agentSide.data, { mode: "skills", key, id }, { open });
  const { state, retry } = agentSide.state === "ready" ? both : agentSide;
  const before = cellAt(both.data, { mode: "agent", key, id })!, after = cellAt(both.data, { mode: "skills", key, id })!;
  const sides: Side[] = [...before.trials.map((trial): Side => ({ mode: "Agent", trial })), ...after.trials.map((trial): Side => ({ mode: "Agent + Skills", trial }))];
  const delta = upliftDelta(before.score, after.score);
  return <>
    <header className="drawer-header"><h1 tabIndex={-1}>{evaluation.title}</h1>
      <ModelLabel agent={agent} cost={null} tokens={null} subscription={false} showSpend={false} />
      <div className="uplift-header-stack"><div className="uplift-banner" role="group" aria-label="Agent and Agent + Skills scores">
        <div className="uplift-side"><span className="eyebrow">Agent</span><b>{percent(before.score)}</b><small><Spend cost={before.cost} tokens={before.tokens} /></small></div>
        <div className="uplift-bridge"><span className="uplift-delta-pill" data-tone={upliftTone(delta)}>{formatDelta(delta)}</span><span className="uplift-bridge-label">Change</span></div>
        <div className="uplift-side uplift-side-end"><span className="eyebrow">Agent + Skills</span><b>{percent(after.score)}</b><small><Spend cost={after.cost} tokens={after.tokens} /></small></div>
      </div></div></header>
    {onBack && <button type="button" className="back-button" onClick={onBack}><ArrowLeft size={14} aria-hidden="true" />Back to {scopeName(selection)}</button>}
    <TaskIntro evaluation={evaluation} />
    <section className="detail-section"><h3>Trials</h3><Trials sides={sides} ready={state === "ready"} />
      {sides.map((side) => {
        const { trial } = side, refusal = trialRefusal(trial), reroute = trialRerouteSentence(trial);
        return <div key={sideName(side)} className="contents">
          {refusal && <RefusalNote refusal={refusal} loading={state === "loading"} trial={sideName(side)} />}
          {trial.limit && <p className="caution">{sideName(side)}: {trial.limit.type} limit: {trial.limit.limit}{trial.limit.reason ? ` · ${trial.limit.reason}` : ""}</p>}
          {reroute && <p className="reroute-note">{sideName(side)}: {reroute}</p>}
        </div>;
      })}</section>
    <section className="detail-section"><h3>Check by check</h3>
      {state === "ready" ? <><p className="muted text-xs">Highlighted checks changed with skills. Open a check for each trial’s reason.</p><Checks evaluation={evaluation} sides={sides} /></>
        : state === "loading" ? <ChecksWait sides={sides} /> : <FileProblem state={state} what="the checks" onRetry={retry} />}</section>
  </>;
}

// Holds the place of the checks while they load. The page knows how many a trial counts.
function ChecksWait({ sides }: { sides: Side[] }) {
  const rows = Math.max(1, ...sides.map(({ trial }) => trial.score.value === null ? 0 : trial.score.total));
  return <><p className="sr-only" role="status">Loading the checks…</p>
    <ul className="verifier-verdict checks" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <li key={index}><Skeleton width="60%" /></li>)}</ul></>;
}

export function SkillsSheet({ shell, board, state, onRetry, opens, onTask, onBack, onClose, onClosed }: Steps & {
  shell: SkillsShell; board: BoardData | undefined; state: FileState; onRetry: () => void; opens: (query: URLSearchParams) => boolean;
  onClose: () => void; onClosed: (event: Event, landed: boolean) => void;
}) {
  const d = useQueryParam("d");
  const selection = useMemo(() => d === null || !board ? null : skillsSelection(new URLSearchParams({ d }), board), [d, board]);
  // A shared link opens the drawer before the task scores are here to fill it.
  const waiting = d !== null && !board && opens(new URLSearchParams({ d })), open = selection !== null || waiting;
  // The drawer keeps showing its last selection while it slides out.
  const [shown, setShown] = useState(selection);
  if (selection && selection !== shown) setShown(selection);
  return <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <SheetContent inert={!open} onCloseAutoFocus={(event) => onClosed(event, shown !== null || d === null)}>
      <SheetTitle className="sr-only">Agent and Agent + Skills details</SheetTitle>
      <SheetDescription className="sr-only">Scores, tasks, checks, costs and trajectories in both modes.</SheetDescription>
      {shown && board ? <SkillsDetail selection={shown} shell={shell} data={board} open={selection !== null}
        onTask={(value) => { if (selection) onTask(value); }} onBack={(value) => { if (selection) onBack(value); }} />
        : <FileStatus state={state} what="the task scores" onRetry={onRetry} />}</SheetContent>
  </Sheet>;
}
