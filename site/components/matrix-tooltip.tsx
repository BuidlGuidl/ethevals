"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import type { EvalCell } from "../src/board";
import { cellRefusalSplit, defensiveBullets, refusalBullets, sentences } from "../src/refusals";
import { taskRerouteLines } from "../src/reroutes";
import { knowledgeTooltipLines } from "./knowledge-uplift";
import { TipBody, unscored, type Lines, type Peers } from "./scores";
import { taskHint } from "./trial-display";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

// The task matrix holds about a thousand scores. One tooltip serves them all: it finds the score or corner icon under
// the pointer or focus, and works out that one's text only when it opens.

// A matrix cell's corner icons. A small corner fits two icons cleanly, so a third moves the reroute into the score's tooltip.
export function matrixMarks(cell: EvalCell) {
  const split = cellRefusalSplit(cell), refusal = refusalBullets(split), defensive = defensiveBullets(split);
  const reroute = taskRerouteLines(cell);
  const crowded = [cell.missing > 0, refusal !== undefined, defensive !== undefined].filter(Boolean).length >= 2;
  return { missing: cell.missing, refusal, defensive, reroute, crowded: crowded && reroute !== undefined };
}

// A Knowledge score's line about its Model only baseline.
export const baselineNote = (cell: EvalCell, baseline: EvalCell | undefined): string | undefined =>
  baseline && knowledgeTooltipLines(baseline.score, cell.score)[0];

export type MatrixTarget = "score" | "refusal" | "defensive" | "reroute" | "unscored";
export type MatrixTip = { text?: Lines; extra?: Lines; bullets?: string[]; kind?: MatrixTarget };

export function matrixTip(target: MatrixTarget, cell: EvalCell, peers: Peers, baseline?: EvalCell): MatrixTip {
  const { reroute, crowded, ...marks } = matrixMarks(cell);
  if (target === "score") {
    const hint = taskHint(cell, peers);
    return { text: crowded ? `${hint}\n${sentences(reroute!)}` : hint, extra: baselineNote(cell, baseline) };
  }
  if (target === "unscored") return { text: unscored(marks.missing) };
  return { bullets: target === "reroute" ? reroute : marks[target], kind: target };
}

const targets = ".score-wrap > .matrix-cell, .corner-marks > *";
const targetOf = (element: Element): MatrixTarget =>
  (["refusal", "defensive", "reroute", "unscored"] as const).find((kind) => element.classList.contains(`${kind}-info`)) ?? "score";

// The delays the site's other tooltips use: a wait on hover, and none right after another one closed.
const hoverDelay = 200, skipDelay = 300;

type Shown = { id: number; element: Element; tip: MatrixTip; box: { left: number; top: number; width: number; height: number } };

// The matrix's scroll area. `tipFor` gives a target's text from its row id and its column among the models.
export function MatrixScroll({ label, tipFor, onRest, onPress, children }: {
  label: string; tipFor: (row: string, column: number, target: MatrixTarget) => MatrixTip | undefined;
  onRest: (place?: { row: string; column: number }) => void; onPress: (place: { row: string; column: number }, event: PointerEvent) => void; children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const over = useRef<Element | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closedAt = useRef(-Infinity), count = useRef(0);
  // Set for the frame after a key moves the focus, while the browser scrolls the focused score into view.
  const settling = useRef(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const tooltipId = useId();

  const find = (event: { target: EventTarget }) => (event.target as Element).closest(targets);
  const placeOf = (element: Element) => ({ row: element.closest("tr")!.id, column: element.closest("td")!.cellIndex - 1 });
  const show = (element: Element) => {
    clearTimeout(timer.current);
    const { row, column } = placeOf(element), tip = tipFor(row, column, targetOf(element));
    if (!tip || !scroll.current) return;
    const frame = scroll.current.getBoundingClientRect(), { left, top, width, height } = element.getBoundingClientRect();
    const { clientLeft, clientTop, scrollLeft, scrollTop } = scroll.current;
    // Radix announces a tooltip that opens so any other one closes. It cannot see this one open.
    document.dispatchEvent(new CustomEvent("tooltip.open"));
    setShown({ id: ++count.current, element, tip,
      box: { left: left - frame.left - clientLeft + scrollLeft, top: top - frame.top - clientTop + scrollTop, width, height } });
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (shown) closedAt.current = performance.now();
    setShown(null);
  };
  const enter = (element: Element | null) => {
    if (over.current === element) return;
    const next = shown !== null || performance.now() - closedAt.current < skipDelay;
    over.current = element;
    onRest(element ? placeOf(element) : undefined);
    if (!element) hide();
    else if (next) show(element);
    else { clearTimeout(timer.current); timer.current = setTimeout(() => show(element), hoverDelay); }
  };
  useEffect(() => () => { clearTimeout(timer.current); cancelAnimationFrame(settling.current); }, []);
  // A scroll or resize moves the scores under the pointer, so it drops the open tooltip and one about to open.
  useEffect(() => {
    const dismiss = () => { over.current = null; hide(); };
    const onScroll = (event: Event) => { if (!settling.current && event.target instanceof Node && event.target.contains(scroll.current)) dismiss(); };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", dismiss);
    return () => { window.removeEventListener("scroll", onScroll, { capture: true }); window.removeEventListener("resize", dismiss); };
  });
  // Screen readers read the open tooltip as the description of the score or icon it explains.
  const described = shown?.element;
  useEffect(() => {
    if (!described) return;
    described.setAttribute("aria-describedby", tooltipId);
    return () => described.removeAttribute("aria-describedby");
  }, [described, tooltipId]);

  return <div ref={scroll} className="table-scroll matrix-scroll" role="region" tabIndex={0} aria-label={label}
    onPointerMove={(event) => { if (event.pointerType !== "touch") enter(find(event)); }}
    onPointerLeave={() => { enter(null); onRest(); }}
    onPointerDown={(event) => { const element = find(event); hide(); if (element) onPress(placeOf(element), event); }}
    onFocus={(event: FocusEvent) => {
      const element = find(event);
      if (!element) return;
      onRest(placeOf(element));
      // A mouse click focuses the score too, and opens its details instead.
      if (!element.matches(":focus-visible")) return;
      cancelAnimationFrame(settling.current);
      settling.current = requestAnimationFrame(() => { settling.current = 0; });
      show(element);
    }}
    onBlur={hide}>
    {children}
    {shown && <Tooltip key={shown.id} open onOpenChange={(open) => { if (!open && !settling.current) hide(); }} disableHoverableContent>
      <TooltipTrigger asChild><span aria-hidden="true" className="matrix-tip-anchor" style={shown.box} /></TooltipTrigger>
      <TooltipContent id={tooltipId} className="tip max-w-[min(90vw,480px)]" data-kind={shown.tip.kind}>
        <TipBody text={shown.tip.text} extra={shown.tip.extra} bullets={shown.tip.bullets} /></TooltipContent>
    </Tooltip>}
  </div>;
}
