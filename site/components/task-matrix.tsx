"use client";

import { Fragment, memo, useCallback, useMemo, type PointerEvent } from "react";
import { agentKey, emptyTrialLabel, type Agent, type BoardData, type DisplayEval, type EvalCell } from "../src/board";
import { agentLabel, harnessLabel, modelLabel, names } from "../src/labels";
import { sentences } from "../src/refusals";
import { repo } from "../src/repo";
import type { Selection } from "../src/selection";
import { matrixFilters } from "../src/task-filters";
import { MatrixScroll, baselineNote, matrixMarks, matrixTip, type MatrixTarget } from "./matrix-tooltip";
import { ModelLabel } from "./model-label";
import { CornerMarks, money, peers, percent, tile, tokens, unscored } from "./scores";
import { detailPath, prefetchAfterRest, prefetchOnPress } from "./task-detail";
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

export const TaskMatrixSection = memo(function TaskMatrixSection({ data, query, onSelect }: {
  data: BoardData; query: URLSearchParams; onSelect: (selection: Selection) => void;
}) {
  const table = data.tables.agent;
  const columns = useMemo(() => table.agents.map((agent): Column => ({
    agent, key: agentKey(agent), label: agentLabel(agent), model: modelLabel(agent.model),
    setup: `${agent.harness ? harnessLabel(agent.harness) : "Model only"} · ${agent.effort ?? "provider default"}`,
  })).sort((a, b) => (table.summaries[b.key].scores.overall ?? -1) - (table.summaries[a.key].scores.overall ?? -1)), [table]);
  const rows = useMemo(() => new Map(table.visible.flatMap((pillar) => table.pillars[pillar].evals.map((entry) => [entry.id, entry.cells] as const))), [table]);
  const baselines = useMemo(() => new Map(data.modelOnlyKnowledge.evals.map((entry) => [entry.id, entry.cells])), [data.modelOnlyKnowledge]);
  const baselineOf = useCallback((id: string) => data.evaluations[id].pillar === "knowledge" ? baselines.get(id) : undefined, [data.evaluations, baselines]);

  const filters = matrixFilters([...rows.keys()].map((id) => data.evaluations[id]), query, table.visible);
  const shown = new Set(filters.filtered.map((task) => task.id));
  const groups = table.visible.map((pillar) => ({ pillar, entries: table.pillars[pillar].evals.filter((entry) => shown.has(entry.id)) }))
    .filter(({ entries }) => entries.length);

  // The tooltip and the prefetch name a task by its row's id.
  const taskOf = (row: string) => row.slice("eval-".length);
  const tipFor = (row: string, column: number, target: MatrixTarget) => {
    const id = taskOf(row), cells = rows.get(id), key = columns[column]?.key;
    return cells && key !== undefined ? matrixTip(target, cells[key], rowPeers(cells, columns), baselineOf(id)?.[key]) : undefined;
  };
  const onRest = (row: string | undefined) => prefetchAfterRest(row === undefined ? undefined : detailPath(data, taskOf(row)));
  const onPress = (row: string, event: PointerEvent) => prefetchOnPress(detailPath(data, taskOf(row)), event);

  return <section id="evals" className="results-section"><div className="section-head"><div><h2>Results by task</h2><p>See each model’s score on every task.</p></div>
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
    </div> : <div className="table-shell"><MatrixScroll label="Task matrix. Scroll for more tasks and models." tipFor={tipFor} onRest={onRest} onPress={onPress}>
      <table className="matrix" role="table"><caption className="sr-only">Task scores by model</caption><thead role="rowgroup"><tr role="row"><th className="row-label" scope="col" role="columnheader">Task</th>
        {columns.map(({ agent, key }) => <th key={key} scope="col" role="columnheader"><ModelLabel agent={agent} cost={table.summaries[key].cost} tokens={table.summaries[key].tokens} subscription={table.summaries[key].subscription} /></th>)}</tr></thead>
        <tbody role="rowgroup">{groups.map(({ pillar, entries }) => <Fragment key={pillar}><tr className="pillar-band" role="row"><th scope="colgroup" colSpan={columns.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
          {entries.map((entry) => <MatrixRow key={entry.id} evaluation={data.evaluations[entry.id]} cells={entry.cells} baseline={baselineOf(entry.id)} columns={columns} onSelect={onSelect} />)}
        </Fragment>)}</tbody></table></MatrixScroll><div className="table-note">Task scores average trial scores. Knowledge rows show harness scores. Click any score to inspect trials.</div></div>}
  </section>;
});
