"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { updateQuery, useQuery } from "./url-state";

// PROTOTYPE #251: Throwaway variant switcher for comparing Knowledge uplift & board UX across /, /compare/, and /how-it-works/.
// Drop this file and losing variants when folding the winning design into #232 and #229.

export type PrototypeVariant = "A" | "B" | "C";

export const PROTOTYPE_VARIANTS: { id: PrototypeVariant; short: string; name: string; summary: string }[] = [
  { id: "A", short: "Quiet", name: "Quiet baseline", summary: "Single-number tiles; toggle Model only / Harness in drawer" },
  { id: "B", short: "Inline", name: "Inline uplift", summary: "→ 62% (+16) sub-line on Knowledge tiles; outcome filters in drawer" },
  { id: "C", short: "Reach + row", name: "Reach bar & sub-row", summary: "Edge reach bar on /; ↳ with harness sub-row on /compare/; grouped drawer" },
];

export function readVariant(query: URLSearchParams): PrototypeVariant {
  const raw = query.get("variant")?.toUpperCase();
  return raw === "B" || raw === "C" ? raw : "A";
}

export function useVariant(): PrototypeVariant {
  return readVariant(useQuery());
}

export function withVariant(href: string, variant: PrototypeVariant): string {
  if (variant === "A") return href;
  const [beforeHash, hash] = href.split("#");
  const [pathname, search] = beforeHash.split("?");
  const params = new URLSearchParams(search ?? "");
  params.set("variant", variant);
  return `${pathname}?${params.toString()}${hash ? `#${hash}` : ""}`;
}

export function PrototypeSwitcher() {
  const query = useQuery();
  const [collapsed, setCollapsed] = useState(false);
  const current = readVariant(query);
  const hidden = query.get("clean") === "1";

  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const ids = PROTOTYPE_VARIANTS.map((item) => item.id);
      const index = ids.indexOf(current);
      const next = ids[(index + (event.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length];
      updateQuery({ variant: next === "A" ? null : next });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [current, hidden]);

  if (hidden) return null;

  const setVariant = (id: PrototypeVariant) => updateQuery({ variant: id === "A" ? null : id });
  const ids = PROTOTYPE_VARIANTS.map((item) => item.id);
  const step = (delta: number) => {
    const next = ids[(ids.indexOf(current) + delta + ids.length) % ids.length];
    setVariant(next);
  };
  const active = PROTOTYPE_VARIANTS.find((item) => item.id === current)!;

  if (collapsed) {
    return <button type="button" className="proto-switcher proto-switcher-mini" onClick={() => setCollapsed(false)}
      aria-label="Open prototype variant switcher">
      <span>Proto #251 · <b>{current}</b></span>
    </button>;
  }

  return <aside className="proto-switcher" aria-label="Prototype variant switcher">
    <div className="proto-switcher-row">
      <span className="proto-switcher-tag">Proto #251</span>
      <button type="button" className="proto-switcher-arrow" aria-label="Previous variant" onClick={() => step(-1)}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <div className="proto-switcher-tabs" role="group" aria-label="Choose prototype variant">
        {PROTOTYPE_VARIANTS.map((item) => <button key={item.id} type="button" aria-pressed={item.id === current}
          onClick={() => setVariant(item.id)}>
          <b>{item.id}</b><span>{item.short}</span>
        </button>)}
      </div>
      <button type="button" className="proto-switcher-arrow" aria-label="Next variant" onClick={() => step(1)}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <button type="button" className="proto-switcher-close" aria-label="Minimize prototype bar" title="Minimize (or add ?clean=1 to URL)"
        onClick={() => setCollapsed(true)}>
        <X size={13} aria-hidden="true" />
      </button>
    </div>
    <p className="proto-switcher-desc"><b>{active.name}:</b> {active.summary}</p>
  </aside>;
}
