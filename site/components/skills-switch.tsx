"use client";

import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

// Keeps "Agent + Skills" visible beside "Agent" (dropping the old "Model only" tab).
export function SkillsTabs() {
  const [open, setOpen] = useState(false);
  return <div className="skills-tabs" role="group" aria-label="Evaluation setup">
    <button type="button" className="skills-tab skills-tab-active" aria-pressed="true">Agent</button>
    <Tooltip open={open} onOpenChange={setOpen} disableHoverableContent>
      <TooltipTrigger asChild>
        <span className="skills-tab-upcoming-wrap" tabIndex={0} onClick={(event) => { event.preventDefault(); setOpen((v) => !v); }}>
          <button type="button" className="skills-tab skills-tab-upcoming" disabled aria-disabled="true">Agent + Skills</button>
        </span>
      </TooltipTrigger>
      <TooltipContent className="tip max-w-80">
        <span className="badge w-fit">Coming soon</span>
        <p className="mt-1 text-muted">The same models and harnesses, plus a pack of ethskills Ethereum guides. Comparing the two isolates the lift from domain context.</p>
      </TooltipContent>
    </Tooltip>
  </div>;
}
