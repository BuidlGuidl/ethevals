export const repo = "https://github.com/BuidlGuidl/ethevals";
export const rawRepo = "https://raw.githubusercontent.com/BuidlGuidl/ethevals/main";
export const siteOrigin = "https://ethevals.com";
// People read the guide on GitHub. Agents read the skill, which the site serves from docs/run-evals-locally/SKILL.md.
export const runGuideUrl = `${repo}/blob/main/docs/run-evals-locally.md`;
export const runSkillPath = "/.well-known/agent-skills/run-evals-locally/SKILL.md";
export const datasetUrl = "https://huggingface.co/datasets/buidlguidl/ethevals";
export const addTaskUrl = `${repo}/blob/main/docs/add-a-task.md`;
// The site's pages, each with a Markdown version beside it that vercel.json serves for `Accept: text/markdown`.
export const pagePaths = ["/", "/compare/", "/evals/", "/how-it-works/"] as const;
export const markdownPath = (page: string) => `${page}index.md`;
