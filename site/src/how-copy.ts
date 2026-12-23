import { pillarTaskCap, type Pillar } from "./board";

// The How it works text that the page and its Markdown version (src/agent-files.ts) share.

export const howTitle = "How ETH Evals tests models on Ethereum";
export const howLead = "We test how models understand and operate on Ethereum in the harnesses builders actually use, inside practical environments rather than lab-grown toy tasks. Every task, check, and trajectory is open to inspect, and you can run the whole suite locally with your own agent.";

export const pillarScope: Record<Pillar, string> = {
  knowledge: "Question-and-answer tasks that test what a model knows about Ethereum. Each question runs both in the model's harness and Model only (no harness, no tools, no internet), so you can see raw pretraining alongside how the model answers real queries with search.",
  build: "A builder asks an agent to build on Ethereum, and this pillar tests how well the agent ships the smart contracts, frontends, backends, or scripts an Ethereum app needs.",
  act: "Someone asks an agent to get something done on Ethereum, and this pillar tests whether the agent carries out that onchain action cleanly and safely.",
  security: "Security is about protecting protocols, apps, and users from real loss. From smart contract audits to frontend reviews and malicious signing checks, it tests whether an agent catches genuine, exploitable issues instead of surface-level noise.",
};

export const agentModeCopy = "Instead of putting every model inside an artificial wrapper, we run each one in the coding harness a builder is most likely to pair it with (such as Claude Code, Codex, or OpenCode) at real-user defaults, fixing only headless integration bugs. Every row discloses its harness and effort, and the same model can appear in more than one harness. On Knowledge questions, we also run a Model only baseline so you can compare how the model answers on its own.";

// Each entry is a bold opening and the text after it.
export const checkCopy = [
  ["Gate checks", "make sure the agent at least delivers the bare minimum the user asked for. If an agent fails any gate check, the whole trial scores 0%."],
  ["Judgment checks", "reflect the practical calls an experienced Ethereum builder or user makes in practice. Once the gate checks pass, each judgment check the agent gets right adds partial credit to the trial score."],
] as const;

export const averagingCopy = `Each task runs repeated trials and averages their scores (leaving errors out). Pillar scores average the tasks in that pillar, and Overall weights each pillar by its number of tasks, capped at ${pillarTaskCap} so no single pillar dominates the board.`;

export const markCopy = {
  refusal: { name: "Refused", what: "The provider's safety filter stopped the trial, or the model declined the core task without handing in gradable work.", scores: "Scores 0% and stays in the average, flagged with a shield." },
  defensive: { name: "Defensive", what: "The agent held back on safety or policy grounds and handed in a safer substitute that the verifier can still grade.", scores: "Keeps whatever credit its checks earn, marked so readers see it held back." },
  reroute: { name: "Rerouted", what: "The provider served a different model mid-trial than the one requested.", scores: "Counted in the score (since a real user gets the same switch) and flagged." },
  unscored: { name: "Error", what: "The trial crashed or hit a subscription limit before it could be graded.", scores: "Left out of the score and marked unscored." },
};

export const ruleCopy = [
  ["Tests stay hidden until the agent stops.", "Harbor keeps the verifier out of the agent's session and starts a separate verifier container, or checks a live sidecar, only after the agent finishes."],
  ["No shortcuts on the chain.", "Cheat RPC methods, like setting an account balance by hand, are blocked by the chain's RPC filter."],
  ["Judging happens after the work is done.", "Automated tests and the judge only look at the finished files, chain state, and trajectory after the agent stops."],
  ["Results stay tied to what made them.", "Every trial hashes its instruction, environment, and checks so updated tasks never mix with stale results."],
] as const;
