"use client";

import { Fragment, memo, useMemo, type CSSProperties } from "react";
import { agentKey, type Agent, type BoardData, type DisplayEval, type EvalCell } from "../src/board";
import { agentLabel, harnessLabel, modelLabel, names } from "../src/labels";
import { cellRefusalSplit, defensiveBullets, refusalBullets, sentences } from "../src/refusals";
import type { Selection } from "../src/selection";
import { changeFilters, skillsFilters, skillsModels, type SkillsShell } from "../src/skills";
import type { FileState } from "./data-file";
import { FileStatus } from "./file-status";
import { formatDelta, upliftDelta, upliftTone } from "./knowledge-uplift";
import { ModelLabel } from "./model-label";
import { CornerMarks, InfoHint, percent } from "./scores";
import { prefetchHandlers } from "./task-detail";
import { updateQuery } from "./url-state";

type Column = { agent: Agent; key: string; label: string };
type Pair = { agent: EvalCell; skills: EvalCell };

const modeLines = ({ agent, skills }: Pair, lines: (cell: EvalCell) => string[] | undefined) => {
  const found = ([["Agent", agent], ["Agent + Skills", skills]] as const).flatMap(([mode, cell]) => (lines(cell) ?? []).map((line) => `${mode}: ${line}`));
  return found.length ? found : undefined;
};

const MatrixRow = memo(function MatrixRow({ evaluation, agent: agentCells, skills: skillsCells, columns, onSelect }: {
  evaluation: DisplayEval; agent: Record<string, EvalCell>; skills: Record<string, EvalCell>; columns: readonly Column[]; onSelect: (selection: Selection) => void;
}) {
  return <tr role="row"><th scope="row" className="row-label" role="rowheader"><span className="eval-title">{evaluation.title}</span><small>{evaluation.id}</small></th>
    {columns.map(({ agent, key, label }) => {
      const pair = { agent: agentCells[key], skills: skillsCells[key] }, before = pair.agent.score, after = pair.skills.score;
      // Phones stack the cells as tiles, so CSS names each tile's model from these attributes.
      const place = { role: "cell", "data-model": modelLabel(agent.model), "data-harness": `${harnessLabel(agent.harness!)} · ${agent.effort ?? "provider default"}` };
      if (before === null || after === null) return <td key={key} {...place}><span className="matrix-cell" data-empty>–</span></td>;
      const delta = upliftDelta(before, after);
      const refusal = modeLines(pair, (cell) => refusalBullets(cellRefusalSplit(cell))), defensive = modeLines(pair, (cell) => defensiveBullets(cellRefusalSplit(cell)));
      return <td key={key} {...place}><div className="score-wrap"><button type="button" className="skills-cell" data-tone={upliftTone(delta)} {...prefetchHandlers(pair.skills.detailPath)}
        aria-label={`${evaluation.title}, ${label}. Agent ${percent(before)}, Agent + Skills ${percent(after)}, ${formatDelta(delta)}.${refusal ? ` ${sentences(refusal)}` : ""}${defensive ? ` ${sentences(defensive)}` : ""} Open details.`}
        onClick={() => onSelect({ evaluation, agent, mode: "skills" })}>
        <span>{percent(before)}</span><span>{percent(after)}</span><b>{formatDelta(delta)}</b>
      </button><CornerMarks refusal={refusal} defensive={defensive} /></div></td>;
    })}</tr>;
});

const changeNames = { gains: "Gains", drops: "Drops", changed: "Changed" };
const changeHint = ["Gains: a model scored higher with skills.", "Drops: a model scored lower with skills.", "Changed: either one. A task can be in both."];

// The heading and filters come with the page. The scores wait for their file, in a box of the table's own height.
export const SkillsMatrixSection = memo(function SkillsMatrixSection({ shell, board, state, onRetry, query, onSelect }: {
  shell: SkillsShell; board: BoardData | undefined; state: FileState; onRetry: () => void; query: URLSearchParams; onSelect: (selection: Selection) => void;
}) {
  const columns = useMemo(() => skillsModels(shell).map(({ agent }): Column => ({ agent, key: agentKey(agent), label: agentLabel(agent) })), [shell]);
  const { available, pillar: only, change, shown, countPillar, countChange, keeps } = skillsFilters(shell, query);
  const groups = board && available.map((pillar) => {
    const { agent, skills } = board.tables;
    return { pillar, entries: agent.pillars[pillar].evals.map((entry, index) => ({ id: entry.id, agent: entry.cells, skills: skills.pillars[pillar].evals[index].cells }))
      .filter((_, index) => keeps(pillar, index)) };
  }).filter(({ entries }) => entries.length);
  return <section id="skills-tasks" className="results-section" tabIndex={-1} aria-label="Results by task"><h2>Results by task</h2>
    <div className="matrix-filters"><p className="eyebrow" role="status">{shown} {shown === 1 ? "task" : "tasks"}</p>
      <div className="task-areas" role="group" aria-label="Filter by pillar">{available.map((pillar) => {
        const count = countPillar(pillar);
        return <button type="button" key={pillar} className="badge" aria-pressed={pillar === only} disabled={!count && pillar !== only}
          onClick={() => updateQuery({ pillar: pillar === only ? null : pillar })}>{names[pillar]} <span>{count}</span></button>;
      })}</div>
      <div className="task-areas" role="group" aria-label="Filter by change">{[undefined, ...changeFilters].map((value) => {
        const count = countChange(value);
        return <button type="button" key={value ?? "all"} className="badge" aria-pressed={value === change} disabled={!count && value !== change}
          onClick={() => updateQuery({ change: value ?? null })}>{value ? changeNames[value] : "All"} <span>{count}</span></button>;
      })}<InfoHint label="Change filters" text={changeHint} /></div>
    </div>
    {!shown ? <div className="empty task-filter-status"><span role="status">No tasks match these filters.</span>
      <button type="button" className="button" onClick={() => updateQuery({ pillar: null, change: null })}>Clear filters</button></div>
      : <div className="table-shell">{groups ? <div className="table-scroll matrix-scroll" role="region" tabIndex={0} aria-label="Scores by task. Scroll for more tasks and models.">
        <table className="matrix skills-matrix" role="table"><caption className="sr-only">Agent and Agent + Skills scores on each task</caption>
          <thead role="rowgroup"><tr role="row"><th className="row-label" scope="col" role="columnheader">Task</th>
            {columns.map(({ agent, key }) => <th key={key} scope="col" role="columnheader"><ModelLabel agent={agent} cost={null} tokens={null} subscription={false} showSpend={false} />
              <span className="skills-cell-head"><span>Agent</span><span>+ Skills</span><span>Change</span></span></th>)}</tr></thead>
          <tbody role="rowgroup">{groups.map(({ pillar, entries }) => <Fragment key={pillar}>
            <tr className="pillar-band" role="row"><th scope="colgroup" colSpan={columns.length + 1} role="columnheader"><span className="band-label">{names[pillar]}<small>{entries.length} {entries.length === 1 ? "task" : "tasks"}</small></span></th></tr>
            {entries.map((entry) => <MatrixRow key={entry.id} evaluation={board!.evaluations[entry.id]} agent={entry.agent} skills={entry.skills} columns={columns} onSelect={onSelect} />)}
          </Fragment>)}</tbody></table></div>
        : <div className="matrix-scroll matrix-wait" style={{ "--rows": shown } as CSSProperties}><FileStatus state={state} what="the task scores" onRetry={onRetry} /></div>}
        <div className="table-note">Task scores average trial scores. Click any score to compare its trials and checks.</div></div>}
  </section>;
});
