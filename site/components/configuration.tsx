import Image from "next/image";
import type { ReactNode } from "react";
import { agentLogo, costNote, programLabel, modelLabel } from "../src/labels";
import { Spend } from "./scores";
import type { Agent } from "../src/board";

// `cost` and `tokens` are what the trials under this label spent. `plan` picks the cost's tooltip.
// `seconds` is a single trial's elapsed time, given only in the trial view.
// `byline` is an extra line under the spend, used by the reroute prototype.
export function Configuration({ agent, cost, tokens, seconds, plan, byline }: {
  agent: Agent; cost: number | null; tokens: number | null; seconds?: number | null; plan: boolean; byline?: ReactNode;
}) {
  const logo = agentLogo(agent);
  return <span className="configuration"><b>
    {logo && <Image className="configuration-icon" src={`/logos/${logo}.svg`} width={14} height={14} alt="" unoptimized />} {modelLabel(agent.model)}</b>
    <small>{agent.agent ? programLabel(agent.agent) : "API call · no tools"} · effort {agent.effort ?? "provider default"}</small>
    <small><Spend cost={cost} tokens={tokens} seconds={seconds} note={costNote(plan)} /></small>
    {byline && <small className="configuration-byline">{byline}</small>}</span>;
}
