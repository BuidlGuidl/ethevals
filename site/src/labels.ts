import type { Agent, Layer, Mode, Pillar } from "./board";

export const names: Record<Pillar, string> = { concepts: "Concepts", build: "Build", act: "Act", security: "Security" };
export const layerNames: Record<Layer, string> = { contracts: "Contracts", frontend: "Frontend", backend: "Backend" };
export const modeHints: Record<Mode, string> = {
  internet: "Measures how agents do Ethereum work with web access, the way developers use them",
  skills: "Measures whether giving agents skills makes them better at Ethereum work",
  vanilla: "Measures what the model learned in training, with no web or tools",
};
export const modeNames: Record<Mode, string> = { internet: "Internet", skills: "Internet + Skills", vanilla: "Model only" };

const programs = new Map([
  ["claude-code", { label: "Claude Code", logo: "claude-code" }],
  ["codex", { label: "Codex", logo: "codex" }],
  ["opencode", { label: "OpenCode", logo: "opencode" }],
]);
const models = new Map([
  ["anthropic/claude-opus-5-5", "Opus 5.5"],
  ["anthropic/claude-fable-5-1", "Fable 5.1"],
  ["anthropic/claude-fable-5-2", "Fable 5.2"],
  ["anthropic/claude-opus-5-6", "Opus 5.6"],
  ["openai/gpt-6.1-sol", "GPT-6.1 Sol"],
  ["openai/gpt-6-astra", "GPT-6 Astra"],
  ["openai/gpt-6.2-astra", "GPT-6.2 Astra"],
  ["openai/gpt-6.3-astra", "GPT-6.3 Astra"],
  ["openai/gpt-6.2-sol", "GPT-6.2 Sol"],
  ["openrouter/moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro"],
  ["openrouter/z-ai/glm-5.3", "GLM 5.3"],
  ["openrouter/deepseek/deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash 1017"],
  ["openrouter/deepseek/deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash 1214"],
  ["openrouter/x-ai/grok-4.7", "Grok 4.7"],
  ["openrouter/google/gemini-4-argon", "Gemini 4 Argon"],
  ["openrouter/google/gemini-4-neon", "Gemini 4 Neon"],
  ["openrouter/google/gemini-helium", "Gemini Helium"],
  ["openrouter/amazon/ergo-1.0", "Ergo 1.0"],
  ["openrouter/meta/muse-glimmer-1.5", "Muse Glimmer 1.5"],
  // Models an agent can fall back to mid-trial.
  ["anthropic/claude-opus-4-8", "Opus 4.8"],
  ["anthropic/claude-opus-5", "Opus 5"],
  ["anthropic/claude-sonnet-5-5", "Sonnet 5.5"],
]);
// Agents often name a model without its provider, as in "claude-opus-4-8" or "google/gemini-4-neon".
const shortNames = new Map([...models].flatMap(([id, label]) =>
  [id.slice(id.indexOf("/") + 1), id.slice(id.lastIndexOf("/") + 1)].map((name) => [name, label] as const)));
const providers = new Map([
  ["anthropic", "claude"], ["openai", "openai"], ["openrouter", "openrouter"],
]);

const snapshot = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;

// Join hard wraps for display; keep blank lines and list items.
export const unwrapPrompt = (text: string) => text.trimEnd().replace(/(\S)\n(?!\n|\s|[-*•]\s|\d+[.)]\s)/g, "$1 ");
export const modelLabel = (id: string) => {
  const base = id.replace(snapshot, "");
  return models.get(id) ?? shortNames.get(id) ?? models.get(base) ?? shortNames.get(base) ?? id;
};
export const programLabel = (id: string) => programs.get(id)?.label ?? id;
export const agentLabel = (agent: Agent) => agent.agent
  ? `${programLabel(agent.agent)} / ${modelLabel(agent.model)}` : modelLabel(agent.model);
// The tooltip on every cost. Return undefined to show costs without one.
export const costNote = (subscription: boolean): string | undefined => subscription ? "Priced at API rates, paid by subscription" : "Priced at API rates";
export const modelLogo = (id: string) => providers.get(id.split("/")[0]);
export const agentLogo = (agent: Agent) => agent.agent
  ? programs.get(agent.agent)?.logo : modelLogo(agent.model);
