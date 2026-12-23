"use client";

import { memo, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { agentKey, pillarTaskCap, pillars, type Pillar } from "../src/board";
import { agentLabel, names } from "../src/labels";
import { defensiveBullets, refusalBullets } from "../src/refusals";
import type { Selection } from "../src/selection";
import { overallStanding, standingRerouteLines, type Standing, type Standings } from "../src/standings";
import { knowledgeSubline, knowledgeTooltipLines } from "./knowledge-uplift";
import { MarkLegend } from "./mark-legend";
import { ModelLabel } from "./model-label";
import { InfoHint, Score, peers } from "./scores";
import { SecuritySwitch } from "./security-switch";
import { SkillsTabs } from "./skills-switch";

type Sort = "overall" | Pillar;

const knowledgeHeaderTooltip = [
  "All four pillars run each model with a harness.",
  "The +pp line shows harness uplift over Model only (no harness, no tools, no internet). Open any score to compare both.",
];

export const LeaderboardSection = memo(function LeaderboardSection({ standings, included, onSelect }: {
  standings: Standings; included: boolean; onSelect: (selection: Selection) => void;
}) {
  const [chosenSort, setSort] = useState<{ key: Sort; ascending: boolean }>({ key: "overall", ascending: false });
  const visible = useMemo(() => pillars.filter((pillar) => included || pillar !== "security"), [included]);
  const rows = useMemo(() => standings.agents.map((agent, index) => {
    const totals = Object.fromEntries(visible.map((pillar) => [pillar, standings.pillars[pillar].models[index]])) as Record<Pillar, Standing>;
    return { agent, key: agentKey(agent), label: agentLabel(agent), totals: { ...totals, overall: overallStanding(standings, index, visible) }, modelOnly: standings.baseline[index] };
  }), [standings, visible]);
  const marks = rows.some(({ totals: { overall } }) => overall.provider + overall.model + overall.defensive + overall.missing + overall.reroutedTrials > 0);
  const sort = chosenSort.key !== "overall" && !visible.includes(chosenSort.key)
    ? { key: "overall" as const, ascending: false } : chosenSort;
  const hasSecurity = standings.pillars.security.tasks > 0;
  const sorted = [...rows].sort((a, b) => {
    const x = a.totals[sort.key].score, y = b.totals[sort.key].score;
    return x === null ? y === null ? a.key.localeCompare(b.key) : 1 : y === null ? -1 : (sort.ascending ? 1 : -1) * (x - y) || a.key.localeCompare(b.key);
  });
  const columns: [Sort, string][] = [["overall", "Overall"], ...visible.map((pillar): [Sort, string] => [pillar, names[pillar]])];
  const columnPeers = Object.fromEntries(columns.map(([column]) => [column, peers(rows.map(({ totals }) => totals[column].score))]));

  return <section id="leaderboard" className="results-section" tabIndex={-1} aria-label="Results"><div className="section-head"><div><h2>Results</h2><p>How models understand, build, act, and audit on Ethereum.</p></div></div>
    <div className="toolbar">
      <SkillsTabs />
      {(hasSecurity || marks) && <div className="toolbar-end">{hasSecurity && <SecuritySwitch included={included} />}{marks && <MarkLegend trigger="toolbar" />}</div>}
    </div>
    {sorted.length ? <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Leaderboard. Scroll horizontally for all columns.">
      <table className="leaderboard"><caption className="sr-only">Model scores, sorted by {sort.key} {sort.ascending ? "ascending" : "descending"}</caption>
        <colgroup><col className="model-col" />{columns.map(([column]) => <col key={column} className="score-col" />)}</colgroup>
        <thead><tr><th scope="col" className="row-label">Model<small>harness · effort</small></th>
          {columns.map(([column, name]) => {
            const sorter = <button className="sort-button" onClick={() => setSort({ key: column, ascending: sort.key === column ? !sort.ascending : false })}>{name}{sort.key === column && (sort.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button>;
            return <th key={column} scope="col" aria-sort={sort.key === column ? sort.ascending ? "ascending" : "descending" : "none"}>
              {column === "knowledge" ? <span className="col-head">{sorter}<InfoHint label="Knowledge" text={knowledgeHeaderTooltip} align="start" /></span> : sorter}
            </th>;
          })}</tr></thead><tbody>{sorted.map(({ agent, key, label, totals, modelOnly }) => <tr key={key}><th scope="row" className="row-label"><ModelLabel agent={agent} cost={totals.overall.cost} tokens={totals.overall.tokens} subscription={totals.overall.subscription} /></th>
            {columns.map(([column, name]) => {
              const standing = totals[column], { score } = standing, refused = standing.provider + standing.model;
              const ratio = column === "security" && refused ? `${refused}/${standing.scored}` : undefined;
              const subline = column === "knowledge" ? knowledgeSubline(modelOnly, score) : undefined;
              const extraHint = column === "knowledge" ? knowledgeTooltipLines(modelOnly, score) : undefined;
              return <td key={column}>
                <Score score={score}
                  peers={columnPeers[column]} best={column === "overall" ? "Best overall" : `Best in ${name}`}
                  label={`${name}, ${label}`}
                  empty={column !== "overall" && !standings.pillars[column].tasks ? "No tasks yet" : standing.errors ? "No scored trials" : "No trials yet"}
                  missing={standing.missing}
                  onOpen={() => onSelect({ agent, mode: "agent", pillar: column === "overall" ? undefined : column })} refusal={refusalBullets(standing, ratio ? standing.scored : undefined)} defensive={defensiveBullets(standing)} ratio={ratio}
                  reroute={standingRerouteLines(standings, standing, column, visible)}
                  subline={subline} extraHint={extraHint} /></td>;
            })}
          </tr>)}</tbody></table></div></div> :
      <div className="empty"><h3>No trials yet</h3><p>No published results match the current tasks. Browse the task catalog below.</p></div>}
    <div className="leaderboard-foot">
      <div className="read-note" id="scoring">Overall weights each pillar by task count, up to {pillarTaskCap}. All four pillars run each model with a harness. In Knowledge, the +pp line shows harness uplift over Model only (no harness, no tools, no internet). {hasSecurity && included && "Turn off Include Security to exclude Security tasks for every model. "}Open any score for trials and trajectories. Green marks each column’s best scores. <Link className="text-link" href="/how-it-works/#hw-scoring">How scoring works →</Link></div>
      <Link className="text-link leaderboard-compare" href={included ? "/compare/" : "/compare/?security=0"}>Compare models →</Link>
    </div>
  </section>;
});
