import { canonicalPillar, pillars, stacks, topics, type DisplayEval, type Pillar, type Stack, type Topic } from "./board";
import { matchesSearch } from "./search";

type Labeled = Pick<DisplayEval, "pillar" | "topic">;
export interface TopicFilterState<T extends Labeled = Labeled> {
  topics: readonly Topic[];
  topic: Topic | undefined;
  forTopics: T[];
}

function presentTopics<T extends Labeled>(tasks: T[], query: URLSearchParams) {
  const present = new Set(tasks.map((task) => task.topic));
  const topicList = topics.filter((value) => present.has(value));
  return { topics: topicList, topic: topicList.find((value) => value === query.get("topic")) };
}

// Filters for the Tasks catalog (`/evals/`): pillar, stack, topic, and a text search over titles, ids, and descriptions.
// Older `?mode=` links are ignored so the catalog stays free of internal mode controls.
// Each count list leaves out its own filter so counts show what selecting another option will match.
// The search narrows every count, and never hides a filter button.
export function catalogFilters<T extends DisplayEval>(tasks: T[], query: URLSearchParams, search = "") {
  const pillar = pillars.find((value) => value === canonicalPillar(query.get("pillar")));
  const inPillar = (task: T) => !pillar || task.pillar === pillar;
  const hasStacks = tasks.some((task) => task.stack?.length);
  const stack = hasStacks ? stacks.find((value) => value === query.get("stack")) : undefined;
  const stackList: readonly Stack[] = stack || tasks.some((task) => inPillar(task) && task.stack?.length) ? stacks : [];
  const inStack = (task: T) => !stack || (task.stack?.includes(stack) ?? false);
  const { topics: topicList, topic } = presentTopics(tasks, query);
  const inTopic = (task: T) => !topic || task.topic === topic;
  const found = tasks.filter((task) => matchesSearch(search, [task.title, task.id, task.description]));
  return {
    pillars, stacks: stackList, topics: topicList, pillar, stack, topic,
    forPillars: found.filter((task) => inStack(task) && inTopic(task)),
    forStacks: found.filter((task) => inPillar(task) && inTopic(task)),
    forTopics: found.filter((task) => inPillar(task) && inStack(task)),
    filtered: found.filter((task) => inPillar(task) && inStack(task) && inTopic(task)),
  };
}

// Filters for the board's task matrix (`/`): pillar and topic.
export function matrixFilters<T extends Labeled>(tasks: T[], query: URLSearchParams, matrixPillars: readonly Pillar[]) {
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
