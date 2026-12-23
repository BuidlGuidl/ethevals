"use client";

import { useRef, useState } from "react";
import { updateQuery, useQuery } from "../../components/url-state";
import { TopicFilters } from "../../components/task-filters";
import { catalogFilters } from "../../src/task-filters";
import { pillars, type Eval } from "../../src/board";
import { names, pillarClass, stackNames, topicNames, unwrapPrompt } from "../../src/labels";
import { repo } from "../../src/repo";

export function Tasks({ tasks }: { tasks: Eval[] }) {
  return <TaskList tasks={tasks} query={useQuery()} />;
}

export function TaskList({ tasks, query }: { tasks: Eval[]; query: URLSearchParams }) {
  const [search, setSearch] = useState("");
  const catalog = useRef<HTMLElement>(null);
  const setAllOpen = (open: boolean) => { for (const row of catalog.current?.querySelectorAll("details") ?? []) row.open = open; };
  const filters = catalogFilters(tasks, query, search);
  const { topic, pillar, stack, forPillars, forStacks, filtered } = filters;
  const choosePillar = (value: typeof pillar) => updateQuery({ pillar: value ?? null });
  const ordered = pillars.flatMap((pillar) => filtered.filter((task) => task.pillar === pillar)
    .sort((a, b) => a.title.localeCompare(b.title)));
  return <main id="main" className="page tasks-page">
    <header className="tasks-head">
      <h1>Tasks</h1>
      <p className="muted">Every task in ETH Evals, its instruction, and its source on GitHub.</p>
    </header>
    <section aria-label="Task counts" className="task-counts">
      {filters.pillars.length > 0 && <div className="task-totals" role="group" aria-label="Filter by pillar">
        <button type="button" aria-pressed={!pillar} onClick={() => choosePillar(undefined)}>
          <span className="eyebrow">Total tasks</span><span className="task-number">{forPillars.length}</span>
        </button>
        {filters.pillars.map((value) => <button type="button" key={value} className={pillarClass(value)} aria-pressed={pillar === value}
          onClick={() => choosePillar(pillar === value ? undefined : value)}>
          <span className="eyebrow">{names[value]}</span>
          <span className="task-number">{forPillars.filter((task) => task.pillar === value).length}</span>
        </button>)}
      </div>}
      {filters.stacks.length > 0 && <div className={`task-areas${pillar ? ` ${pillarClass(pillar)}` : ""}`} role="group" aria-label="Filter by stack">
        {filters.stacks.map((value) => {
          const count = forStacks.filter((task) => task.stack?.includes(value)).length;
          return <button type="button" className="badge" key={value} aria-pressed={stack === value} disabled={count === 0 && stack !== value}
            onClick={() => updateQuery({ stack: stack === value ? null : value })}>{stackNames[value]} <span>{count}</span></button>;
        })}
      </div>}
      <TopicFilters {...filters} />
    </section>
    <div className="task-filter-status">
      <p role="status">{filtered.length} {filtered.length === 1 ? "task" : "tasks"}</p>
      <div className="task-tools">
        {(pillar || stack || topic || search) && <button type="button" className="button"
          onClick={() => { setSearch(""); updateQuery({ mode: null, pillar: null, stack: null, topic: null }); }}>Clear filters</button>}
        <input type="search" className="search-input" aria-label="Search tasks" placeholder="Search tasks" value={search} onChange={(event) => setSearch(event.target.value)} />
        {filtered.length > 0 && <><button type="button" className="text-link" onClick={() => setAllOpen(true)}>Expand all</button>
          <button type="button" className="text-link" onClick={() => setAllOpen(false)}>Collapse all</button></>}
      </div>
    </div>
    <section ref={catalog} aria-label="All tasks" className="task-catalog">
      {ordered.map((task) => <details key={task.id} className="task-row">
        <summary><span className="task-title">{task.title}</span><span className="task-badges">
          <span className={`badge ${pillarClass(task.pillar)}`}>{names[task.pillar]}</span>
          <span className="badge">{topicNames[task.topic]}</span>
          {task.stack?.map((value) => <span key={value} className="badge">{stackNames[value]}</span>)}
        </span></summary>
        <div className="task-instruction"><p className="eyebrow">Instruction</p>
          <pre>{unwrapPrompt(task.instruction)}</pre>
          <a href={`${repo}/blob/main/tasks/${task.id}/README.md`} target="_blank" rel="noreferrer">README on GitHub ↗</a>
        </div>
      </details>)}
      {tasks.length === 0 && <p className="empty">No tasks yet.</p>}
      {tasks.length > 0 && filtered.length === 0 && <p className="empty">No tasks match these filters.</p>}
    </section>
  </main>;
}
