"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowDown, Check, ChevronDown } from "lucide-react";
import { agentKey, pillarTaskCap, type Agent, type BoardData } from "../../src/board";
import { costNote, harnessLabel, names, pillarClass } from "../../src/labels";
import { matchesSearch } from "../../src/search";
import { ModelLabel } from "../../components/model-label";
import type { BoardShell, Standings } from "../../src/standings";
import { useBoard } from "../../components/board-file";
import { FileStatus } from "../../components/file-status";
import { CornerMarks, Hint, InfoHint, RefusalRatio, Spend, UpliftSubline, formulas, percent, peers, pp, standing, tile } from "../../components/scores";
import { MarkLegend } from "../../components/mark-legend";
import { defensiveBullets, refusalBullets, sentences } from "../../src/refusals";
import { TooltipProvider } from "../../components/ui/tooltip";
import { updateQuery, useQuery } from "../../components/url-state";
import { knowledgeSubline, knowledgeTooltipLines } from "../../components/knowledge-uplift";
import {
  availablePillars, compare, compareStandings, modelOnlyKnowledgeScores, quickPresets, rankAll, rankBy, readActivePillars, readPick, sameSet, shortLabel, togglePillar,
  type CompareResult, type Measure, type Scope,
} from "../../src/compare";

export default function Compare({ data }: { data: BoardData | BoardShell }) {
  return <Comparison data={data} query={useQuery()} />;
}

const knowledgeHeaderTooltip = [
  "All four pillars run each model with a harness.",
  "The +pp line shows harness uplift over Model only (no harness, no tools, no internet).",
];

const sharedWhy = [
  "Each pillar keeps tasks where every selected model has at least one scored, non-refused trial.",
  "Scores omit refusals and keep defensive trials.",
  "Spend counts all trials on shared tasks.",
  "Pillars with no shared tasks show – and drop from Overall.",
];

const tasks = (count: number, shared = false) => `${count} ${shared ? "shared " : ""}${count === 1 ? "task" : "tasks"}`;

// Compare shows one four-pillar table (Knowledge, Build, Act, Security). Older links carrying `?mode=` open the same view.
// The page carries each model's totals, so it compares them at once. Shared tasks, and the list of them, wait for the board's file.
export function Comparison({ data: source, query }: { data: BoardData | BoardShell; query: URLSearchParams }) {
  const { shell: { demo, standings }, board, state, retry } = useBoard(source);
  const available = availablePillars(standings);
  const active = readActivePillars(query, available);
  const ranked = rankAll(standings, active);
  const agents = new Map(standings.agents.map((agent) => [agentKey(agent), agent]));
  const chosen = query.has("pick") ? readPick(query.get("pick"), ranked) : ranked.slice(0, 3);
  const shared = query.get("shared") === "1";
  const result = board ? compare({ table: board.tables.agent, activePillars: active, selectedKeys: chosen, shared })
    : compareStandings(standings, active, chosen);
  const modelOnly = board ? modelOnlyKnowledgeScores(board.modelOnlyKnowledge, result)
    : Object.fromEntries(standings.agents.map((agent, index) => [agentKey(agent), standings.baseline[index]]));
  const selected = result.ranked.map((key) => agents.get(key)!);
  const presets = quickPresets(standings, ranked);
  const enough = selected.length >= 2, ready = enough && (board !== undefined || !shared);
  const marks = ready && selected.some((agent) => {
    const { split, reroute } = result.measures[agentKey(agent)].overall;
    return split.provider + split.model + split.defensive > 0 || reroute !== undefined;
  });
  // Freeze the current selection in the URL when a filter changes, so default picks don't swap out from under the reader.
  const pinPick: Record<string, string | null> = query.has("pick") ? {} : { pick: JSON.stringify(chosen) };
  const securityOff = available.includes("security") && !active.includes("security");
  const pick = (key: string) => {
    if (!chosen.includes(key)) updateQuery({ pick: JSON.stringify([...chosen, key]) });
    else if (chosen.length > 1) updateQuery({ pick: JSON.stringify(chosen.filter((value) => value !== key)) });
  };

  return <TooltipProvider delayDuration={200}><main id="main" className="page compare-page">
    {demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <div className="section-head"><h1>Compare models</h1><div className="compare-head-end">
      {ready && <span className="muted">{tasks(result.tasks, result.shared)}</span>}
      <Link className="text-link" href={securityOff ? "/?security=0" : "/"}>← Back to results</Link></div></div>
    {(presets.length > 0 || marks) && <div className="toolbar compare-toolbar">
      {presets.length > 0 && <div className="compare-presets" role="group" aria-label="Quick presets"><span className="eyebrow">Quick presets</span>
        {presets.map((preset) => <button type="button" key={preset.name} className="compare-chip" aria-pressed={sameSet(preset.keys, chosen)}
          onClick={() => updateQuery({ pick: JSON.stringify(preset.keys) })}>{preset.name}</button>)}</div>}
      {marks && <div className="toolbar-end"><MarkLegend trigger="toolbar" /></div>}</div>}
    {standings.agents.length ? <div className="compare-workspace">
      <aside className="compare-rail">
        <div className="compare-options">
          <p className="eyebrow">Pillars in Overall</p>
          <div className="compare-pillars">{available.map((pillar) => {
            const on = active.includes(pillar);
            return <button type="button" key={pillar} className={`compare-chip ${pillarClass(pillar)}`} aria-pressed={on} disabled={on && active.length === 1}
              onClick={() => updateQuery({ ...pinPick, ...togglePillar(pillar, active, available) })}>{names[pillar]}{on && <Check aria-hidden="true" />}</button>;
          })}</div>
          <div className="compare-shared-control">
            <Hint text={sharedWhy}><button type="button" role="switch" aria-checked={shared} className="security-switch"
              onClick={() => updateQuery({ ...pinPick, shared: shared ? null : "1" })}>
              <span className="security-switch-track" aria-hidden="true"><span /></span>Shared non-refused tasks</button></Hint>
            <InfoHint label="Shared non-refused tasks" text={sharedWhy} />
          </div>
        </div>
        <div className="compare-railhead"><b>Models</b><small role="status">{chosen.length} selected</small></div>
        <ModelPicker models={ranked.map((key) => ({ key, agent: agents.get(key)!, label: shortLabel(agents.get(key)!, standings.agents) }))} chosen={chosen} onPick={pick} />
      </aside>
      <section className="compare-canvas" aria-label="Comparison">{ready
        ? <><Cards result={result} selected={selected} />
          {result.shared && <p className="compare-summary"><strong>{tasks(result.tasks, true)}</strong> · Scores omit refused trials. {result.coverage.some((entry) => !entry.kept.length) ? "Overall skips pillars with no shared tasks." : "Defensive trials keep their credit."}</p>}
          <Scores pools={standings.pillars} modelOnly={modelOnly} result={result} selected={selected} />
          {board ? <Breakdown data={board} result={result} selected={selected} />
            : <div className="compare-wait"><FileStatus state={state} what="the shared tasks" onRetry={retry} /></div>}</>
        : enough ? <div className="compare-wait compare-wait-all"><FileStatus state={state} what="the shared tasks" onRetry={retry} /></div>
        : <p className="compare-note">Select at least two models to compare.</p>}</section>
    </div> : <div className="empty"><h3>No models yet</h3><p>Scores will appear when results are published.</p></div>}
  </main></TooltipProvider>;
}

// The models to compare, best first. The filter only narrows this list: a selected model it hides stays selected.
function ModelPicker({ models, chosen, onPick }: {
  models: { key: string; agent: Agent; label: string }[]; chosen: readonly string[]; onPick: (key: string) => void;
}) {
  const [search, setSearch] = useState("");
  const shown = models.filter(({ agent, label }) => matchesSearch(search, [label, agent.model, agent.harness && harnessLabel(agent.harness)]));
  return <>
    <input type="search" className="search-input" aria-label="Filter models" placeholder="Filter models" value={search} onChange={(event) => setSearch(event.target.value)} />
    <div className="compare-checks">{shown.map(({ key, label }) => {
      const on = chosen.includes(key);
      return <label key={key} className="compare-check"><input type="checkbox" checked={on} disabled={on && chosen.length === 1}
        onChange={() => onPick(key)} />{label}</label>;
    })}</div>
    {!shown.length && <p className="compare-empty" role="status">No models match.</p>}
  </>;
}

function Cards({ result, selected }: { result: CompareResult; selected: Agent[] }) {
  const lead = result.measures[agentKey(selected[0])].overall.score;
  const hasLeader = lead !== null && Math.round(lead * 100) > 0;
  return <ol className="compare-cards" style={{ "--n": Math.min(selected.length, 5) } as CSSProperties}>{selected.map((agent, index) => {
    const overall = result.measures[agentKey(agent)].overall;
    const standingText = overall.score === null || !hasLeader ? "–" : index === 0 ? "Leader" : pp(Math.round(overall.score * 100) - Math.round(lead! * 100));
    return <li key={agentKey(agent)} className="compare-card">
      <div className="compare-card-line"><strong>#{index + 1}</strong><span>{standingText}</span></div>
      <div className="compare-card-score">{percent(overall.score)}</div>
      <b>{shortLabel(agent, selected)}</b>
      <small><Spend cost={overall.cost} tokens={overall.tokens} note={costNote(overall.subscription)} /></small>
    </li>;
  })}</ol>;
}

function Scores({ pools, modelOnly, result, selected }: {
  pools: Standings["pillars"]; modelOnly: Record<string, number | null>; result: CompareResult; selected: Agent[];
}) {
  const kept = new Map(result.coverage.map((entry) => [entry.pillar, entry.kept.length]));
  const hasKnowledge = result.scopes.includes("knowledge");
  // A row's name sorts the models by that row. The cards above stay ranked by Overall.
  const [chosenSort, setSort] = useState<Scope>("overall");
  const sort = result.scopes.includes(chosenSort) ? chosenSort : "overall";
  const columns = rankBy(result, sort).map((key) => selected.find((agent) => agentKey(agent) === key)!);
  return <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Model comparison">
    <table className="comparison" style={{ "--n": selected.length } as CSSProperties}>
      <caption className="sr-only">Scores for the selected models, sorted by {sort === "overall" ? "Overall" : names[sort]}</caption>
      <thead><tr><th scope="col">Score<small>{tasks(result.tasks, result.shared)}</small></th>
        {columns.map((agent) => {
          const { cost, tokens, subscription } = result.measures[agentKey(agent)].overall;
          return <th scope="col" key={agentKey(agent)}><ModelLabel agent={agent} cost={cost} tokens={tokens} subscription={subscription} /></th>;
        })}</tr></thead>
      <tbody>{result.scopes.map((scope) => {
        const label = scope === "overall" ? "Overall" : names[scope];
        const rowPeers = peers(selected.map((agent) => result.measures[agentKey(agent)][scope]!.score));
        return <tr key={scope} className={scope === "overall" ? undefined : pillarClass(scope)}><th scope="row" aria-sort={sort === scope ? "descending" : "none"}>
          <span className="col-head"><button type="button" className="sort-button" title={`Sort models by ${label}`} onClick={() => setSort(scope)}>{label}{sort === scope && <ArrowDown size={12} aria-hidden="true" />}</button>
            {scope === "knowledge" && <InfoHint label="Knowledge" text={knowledgeHeaderTooltip} align="start" />}</span>
          {scope !== "overall" && <small>{result.shared ? `${kept.get(scope)} of ${tasks(pools[scope].tasks, true)}` : tasks(pools[scope].tasks)}</small>}</th>
          {columns.map((agent) => {
            const key = agentKey(agent);
            const measure = result.measures[key][scope]!;
            const moKnow = scope === "knowledge" ? modelOnly[key] ?? null : null;
            const subline = scope === "knowledge" ? knowledgeSubline(moKnow, measure.score) : undefined;
            const extraHint = scope === "knowledge" ? knowledgeTooltipLines(moKnow, measure.score) : undefined;
            return <td key={key}><Tile label={label} name={shortLabel(agent, selected)} scope={scope} measure={measure}
              rule={scope === "overall" ? formulas.overall : formulas.pillar} rowPeers={rowPeers} empty={result.shared ? "No shared tasks" : "No scored trials"}
              subline={subline} extraHint={extraHint} /></td>;
          })}
        </tr>;
      })}</tbody></table></div>
    <p className="table-note">Pillar scores average task scores. Overall weights each pillar by task count, up to {pillarTaskCap}.{hasKnowledge ? " All four pillars run each model with a harness, and Knowledge shows harness uplift over Model only." : ""} Spend uses API prices{result.shared ? " for all trials on shared tasks" : ""}. Deltas compare with #1.</p></div>;
}

function Tile({ label, name, scope, measure, rule, rowPeers, empty, subline, extraHint }: {
  label: string; name: string; scope: Scope; measure: Measure; rule: string[]; rowPeers: ReturnType<typeof peers>; empty: string;
  subline?: { text: string; tone?: "up" | "down" | "flat" }; extraHint?: string[];
}) {
  const ratio = scope === "security" && measure.refused > 0;
  const refusal = refusalBullets(measure.split, ratio ? measure.scored : undefined), defensive = defensiveBullets(measure.split);
  const marks = [refusal, defensive, measure.reroute].filter((lines): lines is string[] => lines !== undefined).map(sentences).join(" ");
  const hint = measure.score === null ? [empty] : [standing(measure.score, rowPeers, "Best of selected"), ...rule];
  // The tile takes no keyboard focus, so its name says what its tooltip shows. The note under the table has the formulas.
  const place = measure.score === null ? "" : ` ${standing(measure.score, rowPeers, "Best of selected")}.`;
  const extraLabel = extraHint?.length ? ` ${extraHint.map((line) => /[.!?]$/.test(line) ? line : `${line}.`).join(" ")}` : "";
  return <div className="score-wrap"><Hint text={hint} extra={measure.score === null ? undefined : extraHint} bullets={ratio ? refusal : undefined}>
    <div className="score-cell score-cell-static" role="img" {...tile(measure.score, rowPeers)}
      aria-label={`${label}, ${name}. ${measure.score === null ? empty : percent(measure.score)}.${place}${extraLabel}${marks && ` ${marks}`}`}>
      <span>{percent(measure.score)}</span>{ratio && <RefusalRatio ratio={`${measure.refused}/${measure.scored}`} />}
      {subline && <UpliftSubline text={subline.text} tone={subline.tone} />}
    </div></Hint>
    <CornerMarks refusal={ratio ? undefined : refusal} defensive={defensive} reroute={measure.reroute} /></div>;
}

function Breakdown({ data, result, selected }: { data: BoardData; result: CompareResult; selected: Agent[] }) {
  const label = (keys: string[]) => keys.map((key) => shortLabel(selected.find((agent) => agentKey(agent) === key)!, selected)).join(", ");
  const kept = result.coverage.reduce((sum, entry) => sum + entry.kept.length, 0), pool = result.coverage.reduce((sum, entry) => sum + entry.pool.length, 0);
  // Reasons name models best first, like the cards.
  const inOrder = (keys: string[]) => result.ranked.filter((key) => keys.includes(key));
  return <details className="compare-breakdown"><summary>Shared vs excluded tasks <span>{kept} of {pool} shared</span><ChevronDown aria-hidden="true" /></summary>
    {result.coverage.map((entry) => <div key={entry.pillar} className={pillarClass(entry.pillar)}>
      <b>{names[entry.pillar]} · {entry.kept.length} of {tasks(entry.pool.length, true)}</b>
      {entry.excluded.map((task) => <p key={task.id}><span>{data.evaluations[task.id]?.title ?? task.id}</span><span>
        {task.refusedBy.length > 0 && <span className="refusal-text">Refused by {label(inOrder(task.refusedBy))}</span>}
        {task.refusedBy.length > 0 && task.unscoredBy.length > 0 && " · "}
        {task.unscoredBy.length > 0 && <span className="compare-unscored">Not scored for {label(inOrder(task.unscoredBy))}</span>}</span></p>)}
      {entry.kept.map((id) => <p key={id}><span>{data.evaluations[id]?.title ?? id}</span><span className="compare-shared">Shared</span></p>)}
    </div>)}
  </details>;
}
