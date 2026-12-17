"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, HelpCircle, Info, ShieldAlert, ShieldBan, Split } from "lucide-react";

const rows: { kind: string; icon: ReactNode; label: string; meaning: string; score: string }[] = [
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (provider)", meaning: "Stopped by the provider's safety filter.", score: "0%" },
  { kind: "refusal", icon: <ShieldBan size={15} aria-hidden="true" />, label: "Refused (model)", meaning: "The agent refused the task.", score: "0%" },
  { kind: "defensive", icon: <ShieldAlert size={15} aria-hidden="true" />, label: "Defensive", meaning: "The agent held back on the task and gave a defensive answer.", score: "By checks" },
  { kind: "reroute", icon: <Split size={15} aria-hidden="true" />, label: "Rerouted", meaning: "The provider routed the trial to another model.", score: "Scored" },
  { kind: "unscored", icon: <AlertTriangle size={15} aria-hidden="true" />, label: "Unscored", meaning: "Errored or not run yet.", score: "Excluded" },
];

const width = 440, margin = 8;

// One key for every mark on the board. The popover is fixed to the viewport so a table's overflow cannot clip it,
// and it renders in place so it stays inside the drawer's focus scope. The drawer skips Escape while it is open.
export function MarkLegend({ trigger }: { trigger: "toolbar" | "icon" }) {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!place) return;
    const close = () => setPlace(null);
    const down = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { close(); button.current?.focus(); } };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [place]);
  const toggle = () => {
    if (place || !button.current) return setPlace(null);
    const rect = button.current.getBoundingClientRect();
    const size = Math.min(width, window.innerWidth - 2 * margin);
    const left = Math.max(margin, Math.min(rect.right - size, window.innerWidth - size - margin));
    const below = window.innerHeight - rect.bottom >= rect.top;
    setPlace({ left, width: size, ...below
      ? { top: rect.bottom + 6, maxHeight: window.innerHeight - rect.bottom - 6 - margin }
      : { bottom: window.innerHeight - rect.top + 6, maxHeight: rect.top - 6 - margin } });
  };
  return <span ref={wrap} className="mark-legend">
    <button ref={button} type="button" className={trigger === "toolbar" ? "mark-legend-toolbar" : "mark-legend-icon"}
      aria-expanded={place !== null} aria-label={trigger === "icon" ? "Legend" : undefined} onClick={toggle}>
      {trigger === "toolbar" ? <><Info size={14} aria-hidden="true" />Legend</> : <HelpCircle size={14} aria-hidden="true" />}
    </button>
    {place && <div className="mark-legend-popover" role="dialog" aria-label="Legend" data-mark-legend="true" style={place}>
      <p className="eyebrow">Legend</p>
      <ul>{rows.map((row) => <li key={row.label} data-kind={row.kind}>
        <span className="mark-legend-mark">{row.icon}</span>
        <span><b>{row.label}</b><small>{row.meaning}</small></span>
        <span className="mark-legend-score">{row.score}</span>
      </li>)}</ul>
    </div>}
  </span>;
}
