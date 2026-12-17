import { layers, pillars, type DisplayEval, type Pillar } from "./board";

export function taskFilters<T extends DisplayEval>(tasks: T[], query: URLSearchParams, matrixPillars?: readonly Pillar[]) {
  const pillar = (matrixPillars ?? pillars).find((value) => value === query.get("pillar"));
  const layer = !matrixPillars && pillar === "build" ? layers.find((value) => value === query.get("layer")) : undefined;
  const areas = [...new Set(tasks.flatMap((task) => task.area ? [task.area] : []))].sort((a, b) => a.localeCompare(b));
  const area = areas.find((value) => value === query.get("area"));
  const inArea = tasks.filter((task) => !area || task.area === area);
  const inPillar = tasks.filter((task) => (!pillar || task.pillar === pillar) && (!layer || task.layer === layer));
  const filtered = inPillar.filter((task) => !area || task.area === area);
  return { areas, area, pillar, layer, inArea, inPillar, filtered };
}
