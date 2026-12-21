"use client";

import type { taskFilters } from "../src/task-filters";
import { topicNames } from "../src/labels";
import { updateQuery } from "./url-state";

export function TopicFilters({ topics, topic, inPillar }: ReturnType<typeof taskFilters>) {
  if (!topics.length) return null;
  return <div className="task-areas" role="group" aria-label="Filter by topic">
    {topics.map((value) => {
      const count = inPillar.filter((task) => task.topic === value).length;
      return <button type="button" className="badge" key={value} aria-pressed={topic === value} disabled={!count && topic !== value}
        onClick={() => updateQuery({ topic: topic === value ? null : value })}>{topicNames[value]} <span>{count}</span></button>;
    })}
  </div>;
}
