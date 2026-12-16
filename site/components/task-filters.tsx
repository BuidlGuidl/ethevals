"use client";

import type { taskFilters } from "../src/task-filters";
import { updateQuery } from "./url-state";

export function AreaFilters({ areas, area, inPillar }: ReturnType<typeof taskFilters>) {
  if (!areas.length) return null;
  return <div className="task-areas" role="group" aria-label="Filter by area">
    {areas.map((value) => {
      const count = inPillar.filter((task) => task.area === value).length;
      return <button type="button" className="badge" key={value} aria-pressed={area === value} disabled={!count && area !== value}
        onClick={() => updateQuery({ area: area === value ? null : value })}>{value} <span>{count}</span></button>;
    })}
  </div>;
}
