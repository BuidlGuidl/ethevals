"use client";

// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { useEffect } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { updateQuery } from "./url-state";

const variants = ["A", "B", "C", "D"] as const;
type Variant = typeof variants[number];
const titles = {
  A: "Diagrams-first",
  B: "Worked examples",
  C: "Interactive simulator",
  D: "Editorial prose",
};

export function prototypeVariant(value: string | null) {
  return variants.find((key) => key === value) ?? "A";
}

function select(next: Variant) {
  if (window.location.hash) history.replaceState(history.state, "", location.pathname + location.search);
  updateQuery({ variant: next });
  window.scrollTo(0, 0);
}

function cycle(current: Variant, direction: number) {
  select(variants[(variants.indexOf(current) + direction + variants.length) % variants.length]);
}

export function PrototypeSwitcher({ active }: { active: Variant }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      cycle(active, event.key === "ArrowRight" ? 1 : -1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  return <nav className="proto-switch" aria-label="Prototype variants">
    <b>Prototype</b>
    <div>
      <button aria-label="Previous variant" onClick={() => cycle(active, -1)}><ArrowLeft size={17} /></button>
      {variants.map((key) => <button key={key} aria-pressed={active === key} title={titles[key]}
        onClick={() => select(key)}>{key}</button>)}
      <button aria-label="Next variant" onClick={() => cycle(active, 1)}><ArrowRight size={17} /></button>
    </div>
    <span aria-live="polite">{active} · {titles[active]}</span>
  </nav>;
}
