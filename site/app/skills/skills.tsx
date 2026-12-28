"use client";

import { useCallback } from "react";
import Link from "next/link";
import { fileStore } from "../../components/data-file";
import { useBoard, type LoadedBoard } from "../../components/board-file";
import { SkillsMatrixSection } from "../../components/skills-matrix";
import { SkillsScorecard } from "../../components/skills-scorecard";
import { SkillsSheet, skillsSelection } from "../../components/skills-drawer";
import { TooltipProvider } from "../../components/ui/tooltip";
import { useDrawer } from "../../components/use-drawer";
import { useQuerySlice } from "../../components/url-state";
import { pillars, type BoardData } from "../../src/board";
import { names } from "../../src/labels";
import { readMatrix, skillsFolder } from "../../src/payload";
import { encodeSelection, linkMayOpen, type Selection } from "../../src/selection";
import { pairedPillars, skillBundle, type SkillsShell } from "../../src/skills";

const skillsBoards = fileStore<BoardData>((file) => readMatrix(file, skillsFolder));

export function Skills({ shell }: { shell: SkillsShell }) {
  if (!shell.counts.runs) return <main id="main" className="page skills-page"><DemoBanner demo={shell.demo} /><Head />
    <div className="empty"><h3>No skills trials yet</h3><p>Scores will appear when tasks have trials in both modes.</p></div></main>;
  return <LoadedSkills shell={shell} />;
}

function LoadedSkills({ shell }: { shell: SkillsShell }) {
  return <SkillsComparison shell={shell} loaded={useBoard(shell, skillsBoards)} query={useQuerySlice("pillar", "change")} />;
}

const DemoBanner = ({ demo }: { demo: boolean }) => demo
  ? <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside> : null;

const Head = () => <div className="section-head"><h1>Agent vs Agent + Skills</h1><Link className="text-link" href="/">← Back to results</Link></div>;

export function SkillsComparison({ shell, loaded: { board, state, retry }, query }: {
  shell: SkillsShell; loaded: Pick<LoadedBoard, "board" | "state" | "retry">; query: URLSearchParams;
}) {
  const { counts, skillsHash } = shell, active = pairedPillars(shell), bundle = skillBundle(skillsHash);
  const each = counts.runs / (counts.evals * counts.agents * 2);
  const facts = [`${counts.evals} ${counts.evals === 1 ? "task" : "tasks"} (${active.map((pillar) => names[pillar]).join(", ")})`,
    `${counts.agents} ${counts.agents === 1 ? "model" : "models"}`,
    Number.isInteger(each) ? `${each} ${each === 1 ? "trial" : "trials"} each` : `${counts.runs} trials`,
    ...pillars.filter((pillar) => !active.includes(pillar)).map((pillar) => `${names[pillar]} not run yet`)];
  const opens = useCallback((link: URLSearchParams) => board ? skillsSelection(link, board) !== null : linkMayOpen(link, shell, true), [board, shell]);
  const { show, deeper, back, close, restoreFocus } = useDrawer(opens, "skills-tasks");
  const select = useCallback((value: Selection) => show(encodeSelection(value)), [show]);
  const openTask = useCallback((value: Selection) => deeper(encodeSelection(value)), [deeper]), leaveTask = useCallback((value: Selection) => back(encodeSelection(value)), [back]);
  return <TooltipProvider delayDuration={200}><main id="main" className="page skills-page">
    <DemoBanner demo={shell.demo} /><Head />
    <div className="skills-facts"><p>{facts.join(" · ")}.</p>
      <p>Skills: {bundle && <><a href={bundle.url} target="_blank" rel="noreferrer">{bundle.name}</a> · {bundle.skills} skills · </>}hash <code title={skillsHash}>{skillsHash.slice(0, 12)}</code></p></div>
    <SkillsScorecard shell={shell} active={active} onSelect={select} />
    <SkillsMatrixSection shell={shell} board={board} state={state} onRetry={retry} query={query} onSelect={select} />
    <noscript>Enable JavaScript to see each task’s scores and trials.</noscript>
  </main>
    <SkillsSheet shell={shell} board={board} state={state} onRetry={retry} opens={opens} onTask={openTask} onBack={leaveTask} onClose={close} onClosed={restoreFocus} />
  </TooltipProvider>;
}
