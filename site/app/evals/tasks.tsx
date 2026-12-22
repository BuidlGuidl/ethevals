"use client";

import { updateQuery, useQuery } from "../../components/url-state";
import { TooltipProvider } from "../../components/ui/tooltip";
import { TopicFilters } from "../../components/task-filters";
import { taskFilters } from "../../src/task-filters";
import { evalGroup, pillars, stacks, type Eval } from "../../src/board";
import { names, pillarClass, stackNames, topicNames, unwrapPrompt } from "../../src/labels";
import { repo } from "../../src/repo";

export function Tasks({ tasks }: { tasks: Eval[] }) {
  return <TaskList tasks={tasks} query={useQuery()} />;
}

export function TaskList({ tasks, query }: { tasks: Eval[]; query: URLSearchParams }) {
  const filters = taskFilters(tasks, query);
  const { topic, pillar, stack, inTopic, filtered } = filters;
  const ordered = pillars.flatMap((pillar) => filtered.filter((task) => evalGroup(task) === pillar)
    .sort((a, b) => a.title.localeCompare(b.title)));
  return <TooltipProvider delayDuration={200}><main id="main" className="page tasks-page">
    <h1>Tasks</h1>
    <section aria-label="Task counts" className="task-counts">
      <div className="task-totals" role="group" aria-label="Filter by pillar">
        <button type="button" aria-pressed={!pillar} onClick={() => updateQuery({ pillar: null, stack: null })}>
          <span className="eyebrow">Total tasks</span><span className="task-number">{inTopic.length}</span>
        </button>
        {pillars.map((value) => <button type="button" key={value} className={pillarClass(value)} aria-pressed={pillar === value}
          onClick={() => updateQuery({ pillar: pillar === value ? null : value, stack: null })}>
          <span className="eyebrow">{names[value]}</span>
          <span className="task-number">{inTopic.filter((task) => evalGroup(task) === value).length}</span>
        </button>)}
      </div>
      {pillar === "build" && <div className="task-areas pillar-build" role="group" aria-label="Filter Build tasks by stack">
        {stacks.map((value) => {
          const count = inTopic.filter((task) => task.pillar === "build" && task.stack?.includes(value)).length;
          return <button type="button" className="badge" key={value} aria-pressed={stack === value} disabled={count === 0}
            onClick={() => updateQuery({ stack: stack === value ? null : value })}>{stackNames[value]} <span>{count}</span></button>;
        })}
      </div>}
      <TopicFilters {...filters} />
    </section>
    <div className="task-filter-status">
      <p role="status">{filtered.length} {filtered.length === 1 ? "task" : "tasks"}</p>
      {(pillar || topic) && <button type="button" className="button" onClick={() => updateQuery({ pillar: null, topic: null, stack: null })}>Clear filters</button>}
    </div>
    <section aria-label="All tasks" className="task-catalog">
      {ordered.map((task) => <details key={task.id} className="task-row">
        <summary><span className="task-title">{task.title}</span><span className="task-badges">
          <span className={`badge ${pillarClass(evalGroup(task))}`}>{names[evalGroup(task)]}</span>
          <span className="badge">{topicNames[task.topic]}</span>
        </span></summary>
        <div className="task-instruction"><p className="eyebrow">Instruction</p>
          <pre>{unwrapPrompt(task.instruction)}</pre>
          <a href={`${repo}/blob/main/tasks/${task.id}/README.md`} target="_blank" rel="noreferrer">README on GitHub ↗</a>
        </div>
      </details>)}
      {tasks.length === 0 && <p className="empty">No tasks yet.</p>}
      {tasks.length > 0 && filtered.length === 0 && <p className="empty">No tasks match these filters.</p>}
    </section>
  </main></TooltipProvider>;
}
