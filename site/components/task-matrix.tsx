"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, type CSSProperties } from "react";
import { agentKey, emptyTrialLabel, pillars, type Agent, type BoardData, type DisplayEval, type EvalCell } from "../src/board";
import { agentLabel, harnessLabel, modelLabel, names } from "../src/labels";
import { sentences } from "../src/refusals";
import { repo } from "../src/repo";
import type { Selection } from "../src/selection";
import type { BoardShell } from "../src/standings";
import { matrixFilters } from "../src/task-filters";
import type { FileState } from "./data-file";
import { FileStatus } from "./file-status";
import { MatrixScroll, baselineNote, matrixMarks, matrixTip, type MatrixTarget } from "./matrix-tooltip";
import { ModelLabel } from "./model-label";
import { CornerMarks, money, peers, percent, tile, tokens, unscored } from "./scores";
import { prefetchAfterRest, prefetchOnPress } from "./task-detail";
import { TopicFilters } from "./task-filters";
import { trialHint } from "./trial-display";
import { updateQuery } from "./url-state";

type Cells = Record<string, EvalCell>;
// A model's column. Its key and labels are worked out once, not again in every row.
type Column = { agent: Agent; key: string; label: string; model: string; setup: string };

const rowPeers = (cells: Cells, columns: readonly Column[]) => peers(columns.map(({ key }) => cells[key].score));

// One task across every model. It renders again only when the task, its scores, or the column order change.
const MatrixRow = memo(function MatrixRow({ evaluation, cells, baseline, columns, onSelect }: {
  evaluation: DisplayEval; cells: Cells; baseline: Cells | undefined; columns: readonly Column[]; onSelect: (selection: Selection) => void;
}) {
  const row = rowPeers(cells, columns);
  return <tr role="row" id={`eval-${evaluation.id}`}>
    <th scope="row" className="row-label" role="rowheader"><span className="eval-title">{evaluation.title}</span><small>{evaluation.id}</small></th>
    {columns.map(({ agent, key, label, model, setup }) => {
      const cell = cells[key];
      // Phones stack the cells as tiles, so CSS names each tile's model row, and what it spent, from these attributes.
      const spend = cell.cost === null || cell.tokens === null ? "–" : `${money(cell.cost)} · ${tokens(cell.tokens)} tok`;
      const place = { role: "cell", "data-model": model, "data-harness": `${setup} · ${spend}` };
      if (cell.state === "na" || cell.score === null) return <td key={key} {...place}>
        <span className="matrix-cell" data-empty title={[emptyTrialLabel(cell), ...cell.trials.map(trialHint)].join("\n")}>–</span></td>;
      const { missing, refusal, defensive, reroute, crowded } = matrixMarks(cell);
      const note = baselineNote(cell, baseline?.[key]);
      return <td key={key} {...place}><div className="score-wrap"><button className="matrix-cell" {...tile(cell.score, row)}
        aria-label={`${evaluation.title}, ${label}. Task score ${percent(cell.score)}.${note ? ` ${note}.` : ""}${missing ? ` ${unscored(missing)}` : ""}${refusal ? ` ${sentences(refusal)}` : ""}${defensive ? ` ${sentences(defensive)}` : ""}${reroute ? ` ${sentences(reroute)}` : ""} Open details.`}
        onClick={() => onSelect({ evaluation, agent, mode: "agent" })}>
        {percent(cell.score)}
      </button><CornerMarks plain missing={missing} refusal={refusal} defensive={defensive} reroute={crowded ? undefined : reroute} /></div></td>;
    })}
  </tr>;
});

type Filters = ReturnType<typeof matrixFilters>;

// A link to a task's row, `#eval-<task>`, arrives before the row does. Going to the hash again scrolls to the row and
// highlights it, unless the reader has already moved down the page.
function followRowLink() {
  const { hash } = window.location;
  if (!hash.startsWith("#eval-") || window.scrollY > 0) return;
  // The history entry keeps its state, which the router and the drawer read.
  const { state } = window.history;
  window.location.replace(hash);
  window.history.replaceState(state, "");
}

function Matrix({ data, filters, onSelect }: { data: BoardData; filters: Filters; onSelect: (selection: Selection) => void }) {
  const table = data.tables.agent;
  const columns = useMemo(() => table.agents.map((agent): Column => ({
    agent, key: agentKey(agent), label: agentLabel(agent), model: modelLabel(agent.model),
    setup: `${agent.harness ? harnessLabel(agent.harness) : "Model only"} · ${agent.effort ?? "provider default"}`,
  })).sort((a, b) => (table.summaries[b.key].scores.overall ?? -1) - (table.summaries[a.key].scores.overall ?? -1)), [table]);
  const rows = useMemo(() => new Map(table.visible.flatMap((pillar) => table.pillars[pillar].evals.map((entry) => [entry.id, entry.cells] as const))), [table]);
  const baselines = useMemo(() => new Map(data.modelOnlyKnowledge.evals.map((entry) => [entry.id, entry.cells])), [data.modelOnlyKnowledge]);
  const baselineOf = useCallback((id: string) => data.evaluations[id].pillar === "knowledge" ? baselines.get(id) : undefined, [data.evaluations, baselines]);
  useEffect(followRowLink, []);

  const { pillar: only, topic } = filters;
  const groups = table.visible.filter((pillar) => !only || pillar === only)
    .map((pillar) => ({ pillar, entries: table.pillars[pillar].evals.filter((entry) => !topic || data.evaluations[entry.id].topic === topic) }))
    .filter(({ entries }) => entries.length);

  // The tooltip and the prefetch name a score by its row's id and its column.
  const cellOf = ({ row, column }: { row: string; column: number }) => {
    const id = row.slice("eval-".length), cells = rows.get(id), key = columns[column]?.key;
    return cells && key !== undefined ? { cells, cell: cells[key], baseline: baselineOf(id)?.[key] } : undefined;
  };
  const tipFor = (row: string, column: number, target: MatrixTarget) => {
    const found = cellOf({ row, column });
    return found && matrixTip(target, found.cell, rowPeers(found.cells, columns), found.baseline);
  };

  return <MatrixScroll label="Task matrix. Scroll for more tasks and models." tipFor={tipFor}
    onRest={(place) => prefetchAfterRest(place && cellOf(place)?.cell.detailPath)} onPress={(place, event) => prefetchOnPress(cellOf(place)?.cell.detailPath, event)}>
    <table className="matrix" role="table"><caption className="sr-only">Task scores by model</caption><thead role="rowgroup"><tr role="row"><th className="row-label" scope="col" role="columnheader">Task</th>
      {columns.map(({ agent, key }) => <th key={key} scope="col" role="columnheader"><ModelLabel agent={agent} cost={table.summaries[key].cost} tokens={table.summaries[key].tokens} subscription={table.summaries[key].subscription} /></th>)}</tr></thead>
      <tbody role="rowgroup">{groups.map(({ pillar, entries }) => <Fragment key={pillar}><tr className="pillar-band" role="row"><th scope="colgroup" colSpan={columns.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
        {entries.map((entry) => <MatrixRow key={entry.id} evaluation={data.evaluations[entry.id]} cells={entry.cells} baseline={baselineOf(entry.id)} columns={columns} onSelect={onSelect} />)}
      </Fragment>)}</tbody></table></MatrixScroll>;
}

// The heading and filters come with the page. The scores wait for their file, in a box of the matrix's own height.
export const TaskMatrixSection = memo(function TaskMatrixSection({ topics, included, data, state, onRetry, query, onSelect }: {
  topics: BoardShell["topics"]; included: boolean; data: BoardData | undefined; state: FileState; onRetry: () => void;
  query: URLSearchParams; onSelect: (selection: Selection) => void;
}) {
  const visible = pillars.filter((pillar) => included || pillar !== "security");
  const filters = matrixFilters(visible.flatMap((pillar) => topics[pillar].map((topic) => ({ pillar, topic }))), query, visible);
  const shown = filters.filtered.length;

  return <section id="evals" className="results-section"><div className="section-head"><div><h2>Results by task</h2><p>See each model’s score on every task.</p></div>
    <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">How to add a task ↗</a></div>
    <div className="matrix-filters"><p className="eyebrow">{shown} {shown === 1 ? "task" : "tasks"}</p>
      <div className="task-areas" role="group" aria-label="Filter by pillar">
        {visible.map((pillar) => {
          const count = filters.forPillars.filter((task) => task.pillar === pillar).length;
          return <button type="button" key={pillar} className="badge" aria-pressed={pillar === filters.pillar}
            disabled={!count && pillar !== filters.pillar} onClick={() => updateQuery({ pillar: pillar === filters.pillar ? null : pillar })}>
            {names[pillar]} <span>{count}</span></button>;
        })}
      </div>
      <TopicFilters {...filters} />
    </div>
    {!shown ? <div className="empty task-filter-status"><span role="status">No tasks match these filters.</span>
      <button type="button" className="button" onClick={() => updateQuery({ pillar: null, topic: null })}>Clear filters</button>
    </div> : <div className="table-shell">{data ? <Matrix data={data} filters={filters} onSelect={onSelect} />
      : <div className="matrix-scroll matrix-wait" style={{ "--rows": shown } as CSSProperties}><FileStatus state={state} what="the task scores" onRetry={onRetry} /></div>}
      <div className="table-note">Task scores average trial scores. Knowledge rows show harness scores. Click any score to inspect trials.</div></div>}
  </section>;
});
