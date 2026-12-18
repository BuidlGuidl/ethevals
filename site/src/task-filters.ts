import { canonicalPillar, evalGroup, pillars, stacks, topics, type DisplayEval, type Pillar } from "./board";

// `group` places a task in the board's groups. The Model only table puts every task under questions.
export function taskFilters<T extends DisplayEval>(tasks: T[], query: URLSearchParams, matrixPillars?: readonly Pillar[],
  group: (task: T) => Pillar = (task) => evalGroup(task)) {
  const named = canonicalPillar(query.get("pillar"));
  const pillar = (matrixPillars ?? pillars).find((value) => value === named);
  const stack = !matrixPillars && pillar === "build" ? stacks.find((value) => value === query.get("stack")) : undefined;
  const present = new Set(tasks.map((task) => task.topic));
  const topicList = topics.filter((value) => present.has(value));
  const topic = topicList.find((value) => value === query.get("topic"));
  const inTopic = tasks.filter((task) => !topic || task.topic === topic);
  const inPillar = tasks.filter((task) => (!pillar || group(task) === pillar) && (!stack || task.stack?.includes(stack)));
  const filtered = inPillar.filter((task) => !topic || task.topic === topic);
  return { topics: topicList, topic, pillar, stack, inTopic, inPillar, filtered };
}
