"use client";

import { Tooltip, TooltipContent, TooltipTrigger, useTapTooltip } from "./ui/tooltip";

// Keeps "Agent + Skills" visible beside "Agent" (dropping the old "Model only" tab).
export function SkillsTabs() {
  const tap = useTapTooltip();
  return <div className="skills-tabs" role="group" aria-label="Evaluation setup">
    <button type="button" className="skills-tab skills-tab-active" aria-pressed="true">Agent</button>
    <Tooltip {...tap.root} disableHoverableContent>
      <TooltipTrigger asChild>
        <span className="skills-tab-upcoming-wrap" tabIndex={0} {...tap.trigger}>
          <button type="button" className="skills-tab skills-tab-upcoming" disabled aria-disabled="true">Agent + Skills</button>
        </span>
      </TooltipTrigger>
      <TooltipContent className="tip max-w-80">
        <span className="badge w-fit">Coming soon</span>
        <p className="mt-1 text-muted">The same models and harnesses equipped with Ethereum skills, measuring how much domain context lifts performance on real Ethereum work.</p>
      </TooltipContent>
    </Tooltip>
  </div>;
}
