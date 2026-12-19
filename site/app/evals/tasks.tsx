"use client";

import { updateQuery, useQuery } from "../../components/url-state";
import { TooltipProvider } from "../../components/ui/tooltip";
import { TopicFilters } from "../../components/task-filters";
import { catalogFilters, taskModes, type TaskMode } from "../../src/task-filters";
import { pillars, type Eval } from "../../src/board";
import { modeNames, names, pillarClass, stackNames, topicNames, unwrapPrompt } from "../../src/labels";
import { repo } from "../../src/repo";

export function Tasks({ tasks }: { tasks: Eval[] }) {
  return <TaskList tasks={tasks} query={useQuery()} />;
}

const modeOptions: [TaskMode | undefined, string][] = [[undefined, "All"], ["agent", modeNames.agent], ["model-only", modeNames["model-only"]]];

export function TaskList({ tasks, query }: { tasks: Eval[]; query: URLSearchParams }) {
  const filters = catalogFilters(tasks, query);
  const { mode, topic, pillar, stack, forPillars, forStacks, filtered } = filters;
  // Changing the mode clears pillar, stack, and topic so hidden URL parameters never resurface later.
  const chooseMode = (value: TaskMode | undefined) => updateQuery({ mode: value ?? null, pillar: null, stack: null, topic: null });
  const choosePillar = (value: typeof pillar) => updateQuery({ pillar: value ?? null });
  const ordered = pillars.flatMap((pillar) => filtered.filter((task) => task.pillar === pillar)
    .sort((a, b) => a.title.localeCompare(b.title)));
  return <TooltipProvider delayDuration={200}><main id="main" className="page tasks-page">
    <h1>Tasks</h1>
    <section aria-label="Task counts" className="task-counts">
      <div className="task-areas" role="group" aria-label="Filter by mode">
        {modeOptions.map(([value, label]) => <button type="button" className="badge" key={label} aria-pressed={mode === value}
          onClick={() => chooseMode(value)}>{label}</button>)}
      </div>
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
      {(mode || pillar || stack || topic) && <button type="button" className="button"
        onClick={() => updateQuery({ mode: null, pillar: null, stack: null, topic: null })}>Clear filters</button>}
    </div>
    <section aria-label="All tasks" className="task-catalog">
      {ordered.map((task) => <details key={task.id} className="task-row">
        <summary><span className="task-title">{task.title}</span><span className="task-badges">
          <span className={`badge ${pillarClass(task.pillar)}`}>{names[task.pillar]}</span>
          <span className="badge">{topicNames[task.topic]}</span>
          {task.stack?.map((value) => <span key={value} className="badge">{stackNames[value]}</span>)}
          {taskModes.filter((value) => task.modes.includes(value)).map((value) => <span key={value} className="badge">{modeNames[value]}</span>)}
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
