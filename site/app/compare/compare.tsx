"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { agentKey, type Agent, type BoardData, type Mode } from "../../src/board";
import { readMode } from "../../src/modes";
import { costNote, names, pillarClass } from "../../src/labels";
import { Configuration } from "../../components/configuration";
import { ModeToggle } from "../../components/mode-toggle";
import { CornerMarks, Hint, InfoHint, RefusalRatio, Spend, percent, peers, pp, standing, tile } from "../../components/scores";
import { MarkLegend } from "../../components/mark-legend";
import { defensiveBullets, refusalBullets, sentences } from "../../src/refusals";
import { TooltipProvider } from "../../components/ui/tooltip";
import { updateQuery, useQuery } from "../../components/url-state";
import {
  availablePillars, carryPick, compare, maxPicks, quickPresets, rankAll, readActivePillars, readPick, sameSet, shortLabel, togglePillar,
  type CompareResult, type Measure, type Scope,
} from "../../src/compare";

export default function Compare({ data }: { data: BoardData }) {
  return <Comparison data={data} query={useQuery()} />;
}

const sharedWhy = [
  "Each pillar keeps tasks where every selected model has at least one scored, non-refused trial.",
  "Scores omit refusals and keep defensive trials.",
  "Spend counts all trials on shared tasks.",
  "Pillars with no shared tasks show – and drop from Overall.",
];

const tasks = (count: number, shared = false) => `${count} ${shared ? "shared " : ""}${count === 1 ? "task" : "tasks"}`;

// Model only has no pillars to toggle: its Overall averages every question.
const hasPillars = (mode: Mode) => mode !== "model-only";

function view(data: BoardData, mode: Mode, query: URLSearchParams) {
  const table = data.tables[mode];
  const available = availablePillars(table), showPillars = hasPillars(mode);
  const active = showPillars ? readActivePillars(query, available) : available;
  const ranked = rankAll({ table, availablePillars: available, showPillars, activePillars: active });
  return { table, available, showPillars, active, ranked };
}

export function Comparison({ data, query }: { data: BoardData; query: URLSearchParams }) {
  const mode = readMode(query.get("mode"));
  const { table, available, showPillars, active, ranked } = view(data, mode, query);
  const agents = new Map(table.agents.map((agent) => [agentKey(agent), agent]));
  const chosen = query.has("pick") ? readPick(query.get("pick"), ranked) : ranked.slice(0, 3);
  const result = compare({ table, availablePillars: available, showPillars, activePillars: active, selectedKeys: chosen, shared: query.get("shared") === "1" });
  const selected = result.ranked.map((key) => agents.get(key)!);
  const presets = quickPresets(table, ranked);
  const ready = selected.length >= 2;
  const marks = ready && selected.some((agent) => {
    const { split, reroute } = result.measures[agentKey(agent)].overall;
    return split.provider + split.model + split.defensive > 0 || reroute !== undefined;
  });
  // Freeze the current selection in the URL when a filter changes, so default picks don't swap out from under the reader.
  const pinPick: Record<string, string | null> = query.has("pick") ? {} : { pick: JSON.stringify(chosen) };
  const securityOff = showPillars ? available.includes("security") && !active.includes("security") : query.get("security") === "0";
  const changeMode = (next: Mode) => {
    const carried = carryPick(selected, view(data, next, query).ranked, data.tables[next]);
    updateQuery({ mode: next, shared: null, pick: carried.length >= 2 ? JSON.stringify(carried) : null });
  };
  const pick = (key: string) => {
    if (!chosen.includes(key)) { if (chosen.length < maxPicks) updateQuery({ pick: JSON.stringify([...chosen, key]) }); }
    else if (chosen.length > 1) updateQuery({ pick: JSON.stringify(chosen.filter((value) => value !== key)) });
  };

  return <TooltipProvider delayDuration={200}><main id="main" className="page compare-page">
    {data.demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <div className="section-head"><h1>Compare configurations</h1><div className="compare-head-end">
      {ready && <span className="muted">{tasks(result.tasks, result.shared)}</span>}
      <Link className="text-link" href={`/?mode=${mode}${securityOff ? "&security=0" : ""}`}>← Back to results</Link></div></div>
    <div className="toolbar compare-toolbar"><ModeToggle mode={mode} onChange={changeMode} />
      {presets.length > 0 && <div className="compare-presets" role="group" aria-label="Quick presets"><span className="eyebrow">Quick presets</span>
        {presets.map((preset) => <button type="button" key={preset.name} className="compare-chip" aria-pressed={sameSet(preset.keys, chosen)}
          onClick={() => updateQuery({ pick: JSON.stringify(preset.keys) })}>{preset.name}</button>)}</div>}
      {marks && <div className="toolbar-end"><MarkLegend trigger="toolbar" /></div>}</div>
    {table.agents.length ? <div className="compare-workspace">
      <aside className="compare-rail">
        {showPillars && <div className="compare-options">
          <p className="eyebrow">Pillars in Overall</p>
          <div className="compare-pillars">{available.map((pillar) => {
            const on = active.includes(pillar);
            return <button type="button" key={pillar} className={`compare-chip ${pillarClass(pillar)}`} aria-pressed={on} disabled={on && active.length === 1}
              onClick={() => updateQuery({ ...pinPick, ...togglePillar(pillar, active, available) })}>{names[pillar]}{on && <Check aria-hidden="true" />}</button>;
          })}</div>
          <div className="compare-shared-control">
            <Hint text={sharedWhy}><button type="button" role="switch" aria-checked={query.get("shared") === "1"} className="security-switch"
              onClick={() => updateQuery({ ...pinPick, shared: query.get("shared") === "1" ? null : "1" })}>
              <span className="security-switch-track" aria-hidden="true"><span /></span>Shared non-refused tasks</button></Hint>
            <InfoHint label="Shared non-refused tasks" text={sharedWhy} />
          </div>
        </div>}
        <div className="compare-railhead"><b>Models</b><small role="status">{chosen.length}/{maxPicks} selected</small></div>
        <div className="compare-checks">{ranked.map((key) => {
          const on = chosen.includes(key);
          return <label key={key} className="compare-check"><input type="checkbox" checked={on} disabled={!on && chosen.length >= maxPicks}
            onChange={() => pick(key)} />{shortLabel(agents.get(key)!, table.agents)}</label>;
        })}</div>
      </aside>
      <section className="compare-canvas" aria-label="Comparison">{ready
        ? <><Cards result={result} selected={selected} />
          {result.shared && <p className="compare-summary"><strong>{tasks(result.tasks, true)}</strong> · Scores omit refused trials. {result.coverage.some((entry) => !entry.kept.length) ? "Overall skips pillars with no shared tasks." : "Defensive trials keep their credit."}</p>}
          <Scores result={result} selected={selected} showPillars={showPillars} />
          {showPillars && <Breakdown data={data} result={result} selected={selected} />}</>
        : <p className="compare-note">Select at least two models to compare.</p>}</section>
    </div> : <div className="empty"><h3>No configurations yet</h3><p>Scores will appear when results are published.</p></div>}
  </main></TooltipProvider>;
}

function Cards({ result, selected }: { result: CompareResult; selected: Agent[] }) {
  const lead = result.measures[agentKey(selected[0])].overall.score;
  return <ol className="compare-cards" style={{ "--n": selected.length } as CSSProperties}>{selected.map((agent, index) => {
    const overall = result.measures[agentKey(agent)].overall;
    const standingText = overall.score === null ? "–" : index === 0 ? "Leader" : pp(Math.round(overall.score * 100) - Math.round(lead! * 100));
    return <li key={agentKey(agent)} className="compare-card">
      <div className="compare-card-line"><strong>#{index + 1}</strong><span>{standingText}</span></div>
      <div className="compare-card-score">{percent(overall.score)}</div>
      <b>{shortLabel(agent, selected)}</b>
      <small><Spend cost={overall.cost} tokens={overall.tokens} note={costNote(overall.subscription)} /></small>
    </li>;
  })}</ol>;
}

function Scores({ result, selected, showPillars }: { result: CompareResult; selected: Agent[]; showPillars: boolean }) {
  const counts = new Map(result.coverage.map((entry) => [entry.pillar, entry]));
  const overallRule = showPillars ? "Overall gives each scored pillar equal weight." : "Overall averages all questions.";
  return <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Configuration comparison">
    <table className="comparison" style={{ "--n": selected.length } as CSSProperties}>
      <caption className="sr-only">Compare scores for selected configurations</caption>
      <thead><tr><th scope="col">Score<small>{tasks(result.tasks, result.shared)}</small></th>
        {selected.map((agent) => {
          const { cost, tokens, subscription } = result.measures[agentKey(agent)].overall;
          return <th scope="col" key={agentKey(agent)}><Configuration agent={agent} cost={cost} tokens={tokens} subscription={subscription} /></th>;
        })}</tr></thead>
      <tbody>{result.scopes.map((scope) => {
        const label = scope === "overall" ? "Overall" : names[scope];
        const coverage = scope === "overall" ? undefined : counts.get(scope);
        const pool = scope === "overall" ? 0 : coverage?.pool.length ?? 0;
        const rowPeers = peers(selected.map((agent) => result.measures[agentKey(agent)][scope]!.score));
        return <tr key={scope} className={scope === "overall" ? undefined : pillarClass(scope)}><th scope="row">{label}
          {scope !== "overall" && coverage && <small>{result.shared ? `${coverage.kept.length} of ${tasks(pool, true)}` : tasks(pool)}</small>}</th>
          {selected.map((agent) => <td key={agentKey(agent)}><Tile label={label} name={shortLabel(agent, selected)} scope={scope} measure={result.measures[agentKey(agent)][scope]!}
            rule={scope === "overall" ? overallRule : "Pillar scores average task scores."} rowPeers={rowPeers} empty={result.shared ? "No shared tasks" : "No scored trials"} /></td>)}
        </tr>;
      })}</tbody></table></div>
    <p className="table-note">{overallRule} Spend uses API prices{result.shared ? " for all trials on shared tasks" : ""}. Deltas compare with #1.</p></div>;
}

function Tile({ label, name, scope, measure, rule, rowPeers, empty }: {
  label: string; name: string; scope: Scope; measure: Measure; rule: string; rowPeers: ReturnType<typeof peers>; empty: string;
}) {
  const ratio = scope === "security" && measure.refused > 0;
  const refusal = refusalBullets(measure.split, ratio ? measure.scored : undefined), defensive = defensiveBullets(measure.split);
  const marks = [refusal, defensive, measure.reroute].filter((lines): lines is string[] => lines !== undefined).map(sentences).join(" ");
  const hint = measure.score === null ? [empty] : [standing(measure.score, rowPeers, "Best of selected"), rule];
  return <div className="score-wrap"><Hint text={hint} bullets={ratio ? refusal : undefined}>
    <div className="score-cell score-cell-static" tabIndex={0} {...tile(measure.score, rowPeers)}
      aria-label={`${label}, ${name}. ${measure.score === null ? empty : percent(measure.score)}.${marks && ` ${marks}`}`}>
      <span>{percent(measure.score)}</span>{ratio && <RefusalRatio ratio={`${measure.refused}/${measure.scored}`} />}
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
