import { canonicalPillar, pillars, stacks, topics, type DisplayEval, type Pillar, type Stack, type Topic } from "./board";
import { canonicalMode } from "./modes";

// The Tasks page filters by these modes. No mode shows every task.
export type TaskMode = "agent" | "model-only";
export const taskModes: readonly TaskMode[] = ["agent", "model-only"];
export function readTaskMode(value: string | null): TaskMode | undefined {
  const mode = canonicalMode(value);
  return taskModes.find((item) => item === mode);
}

export interface TopicFilterState<T extends DisplayEval = DisplayEval> {
  topics: readonly Topic[];
  topic: Topic | undefined;
  forTopics: T[];
}

function presentTopics<T extends DisplayEval>(tasks: T[], query: URLSearchParams) {
  const present = new Set(tasks.map((task) => task.topic));
  const topicList = topics.filter((value) => present.has(value));
  return { topics: topicList, topic: topicList.find((value) => value === query.get("topic")) };
}

// Filters for the Tasks catalog (`/evals/`): mode, pillar, stack, and topic.
// Each count list leaves out its own filter so counts show what selecting another option will match.
export function catalogFilters<T extends DisplayEval>(tasks: T[], query: URLSearchParams) {
  const mode = readTaskMode(query.get("mode"));
  const pool = mode ? tasks.filter((task) => task.modes.includes(mode)) : tasks;
  // Every Model only task is a Knowledge question, so Model only needs no pillar filter.
  const pillarList: readonly Pillar[] = mode === "model-only" ? [] : pillars;
  const pillar = pillarList.find((value) => value === canonicalPillar(query.get("pillar")));
  const inPillar = (task: T) => !pillar || task.pillar === pillar;
  const modeHasStacks = pool.some((task) => task.stack?.length);
  const stack = modeHasStacks ? stacks.find((value) => value === query.get("stack")) : undefined;
  const stackList: readonly Stack[] = stack || pool.some((task) => inPillar(task) && task.stack?.length) ? stacks : [];
  const inStack = (task: T) => !stack || (task.stack?.includes(stack) ?? false);
  const { topics: topicList, topic } = presentTopics(pool, query);
  const inTopic = (task: T) => !topic || task.topic === topic;
  return {
    mode, pillars: pillarList, stacks: stackList, topics: topicList, pillar, stack, topic,
    forPillars: pool.filter((task) => inStack(task) && inTopic(task)),
    forStacks: pool.filter((task) => inPillar(task) && inTopic(task)),
    forTopics: pool.filter((task) => inPillar(task) && inStack(task)),
    filtered: pool.filter((task) => inPillar(task) && inStack(task) && inTopic(task)),
  };
}

// Filters for the board's task matrix (`/`): pillar and topic.
export function matrixFilters<T extends DisplayEval>(tasks: T[], query: URLSearchParams, matrixPillars: readonly Pillar[]) {
  const pillar = matrixPillars.find((value) => value === canonicalPillar(query.get("pillar")));
  const inPillar = (task: T) => !pillar || task.pillar === pillar;
  const { topics: topicList, topic } = presentTopics(tasks, query);
  const inTopic = (task: T) => !topic || task.topic === topic;
  return {
    topics: topicList, pillar, topic,
    forPillars: tasks.filter(inTopic),
    forTopics: tasks.filter(inPillar),
    filtered: tasks.filter((task) => inPillar(task) && inTopic(task)),
  };
}
