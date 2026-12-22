import Image from "next/image";
import { agentLogo, costNote, harnessLabel, modelLabel } from "../src/labels";
import { Spend } from "./scores";
import type { Agent } from "../src/board";

// A board row's label: the model, then its harness and effort. `cost` and `tokens` are what the trials under
// this label spent. `subscription` picks the cost's tooltip. `seconds` is a single trial's elapsed time, given only in the trial view.
// `showSpend` drops the spend line when the caller shows spend elsewhere.
export function ModelLabel({ agent, cost, tokens, seconds, subscription, showSpend = true }: {
  agent: Agent; cost: number | null; tokens: number | null; seconds?: number | null; subscription: boolean; showSpend?: boolean;
}) {
  const logo = agentLogo(agent);
  return <span className="model-label"><b>
    {logo && <Image className="model-label-icon" src={`/logos/${logo}.svg`} width={14} height={14} alt="" unoptimized />} {modelLabel(agent.model)}</b>
    <small>{agent.harness ? harnessLabel(agent.harness) : "Model only"} · effort {agent.effort ?? "provider default"}</small>
    {showSpend && <small><Spend cost={cost} tokens={tokens} seconds={seconds} note={costNote(subscription)} /></small>}</span>;
}
