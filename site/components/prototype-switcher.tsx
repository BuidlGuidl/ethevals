"use client";
// THROWAWAY PROTOTYPE: the floating bar that flips ?variant= and jumps to real cases. Development builds only.
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Crosshair } from "lucide-react";
import { agentKey, type BoardData, type Pillar } from "../src/board";
import { encodeSelection, type Selection } from "../src/selection";
import { protoEnabled, protoVariants, refusalsLink, variantInfo, type ProtoVariant } from "../src/prototype-refusals";
import { updateQuery } from "./url-state";

type Case = { label: string; note: string; selection?: Selection };

// Cases resolve from the full board (Security included) by model and task id, so a stale key shows as unavailable instead of a broken drawer.
function cases(data: BoardData): Case[] {
  const table = data.tables.internet;
  const agent = (model: string) => table.agents.find((item) => item.model === model);
  const pillar = (model: string, value: Pillar | undefined, label: string, note: string): Case => {
    const found = agent(model);
    return { label, note, selection: found && (!value || table.visible.includes(value)) ? { agent: found, mode: "internet", pillar: value } : undefined };
  };
  const task = (model: string, id: string, label: string, note: string, run?: number): Case => {
    const found = agent(model), evaluation = data.evaluations[id];
    const cell = found && evaluation && table.visible.includes(evaluation.pillar)
      ? table.pillars[evaluation.pillar].evals.find((entry) => entry.id === id)?.cells[agentKey(found)] : undefined;
    const ok = cell && cell.state !== "na" && (run === undefined || cell.trials.some((trial) => trial.trial === run));
    return { label, note, selection: ok ? { agent: found!, mode: "internet", evaluation, run } : undefined };
  };
  return [
    pillar("openai/gpt-6.3-astra", "security", "GPT-6.3 Astra · Security", "Level 1: refused by model and defensive"),
    pillar("openai/gpt-6.1-sol", "act", "GPT-6.1 Sol · Act", "Level 1: defensive only"),
    pillar("openai/gpt-6-astra", undefined, "GPT-6 Astra · Overall", "Level 1: provider, model and defensive"),
    pillar("openai/gpt-6.2-sol", "security", "GPT-6.2 Sol · Security", "Level 1: many provider stops"),
    task("openai/gpt-6.3-astra", "audit-the-compact", "The Compact · GPT-6.3 Astra", "Level 2: defensive and refused side by side"),
    task("openai/gpt-6-astra", "compound-supply-cap", "Compound cap · GPT-6 Astra #1", "Level 3: Act defensive, failed gate check", 1),
    task("openai/gpt-6-astra", "audit-1inch-swapvm", "1inch SwapVM · GPT-6 Astra #1", "Level 3: refused (provider)", 1),
  ];
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null);

export function PrototypeSwitcher({ data, variant }: { data: BoardData; variant: ProtoVariant }) {
  const [open, setOpen] = useState(false);
  const index = protoVariants.indexOf(variant);
  const step = (by: number) => updateQuery({ variant: protoVariants[(index + by + protoVariants.length) % protoVariants.length] });
  useEffect(() => {
    if (!protoEnabled) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || typing(event.target)) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        updateQuery({ variant: protoVariants[(index + (event.key === "ArrowLeft" ? -1 : 1) + protoVariants.length) % protoVariants.length] });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [index]);
  // Tests and production builds never show the bar.
  if (!protoEnabled) return null;
  const info = variantInfo[variant];
  const jump = (selection?: Selection) => {
    setOpen(false);
    if (!selection) { updateQuery({ d: null }); window.scrollTo({ top: 0 }); return; }
    // A Security case needs Security included.
    const security = selection.pillar === "security" || selection.evaluation?.pillar === "security";
    updateQuery({ d: encodeSelection(selection), ...security ? { security: null } : {} });
  };
  return <div className="proto-switcher" data-proto-switcher="true">
    {open && <div className="proto-cases" role="menu" aria-label="Jump to case">
      <button type="button" role="menuitem" onClick={() => jump()}><b>Leaderboard</b><small>Close the drawer, back to top</small></button>
      {cases(data).map((item) => <button type="button" role="menuitem" key={item.label} disabled={!item.selection}
        onClick={() => jump(item.selection)}><b>{item.label}</b><small>{item.selection ? item.note : "Not on this board"}</small></button>)}
      <Link role="menuitem" href={refusalsLink} onClick={() => setOpen(false)}><b>How it works · #hw-refusals</b><small>The written key</small></Link>
    </div>}
    <button type="button" className="proto-arrow" aria-label="Previous variant" onClick={() => step(-1)}><ChevronLeft size={16} /></button>
    <div className="proto-label" aria-live="polite"><b>{variant === "current" ? "Today" : `${variant} · ${info.name}`}</b><small>{info.summary}</small></div>
    <button type="button" className="proto-arrow" aria-label="Next variant" onClick={() => step(1)}><ChevronRight size={16} /></button>
    <button type="button" className="proto-jump" aria-expanded={open} onClick={() => setOpen(!open)}><Crosshair size={14} aria-hidden="true" />Jump to case</button>
  </div>;
}
