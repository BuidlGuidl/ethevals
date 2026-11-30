"use client";

// THROWAWAY PROTOTYPE. The Trial view's account of the moment a trial switched model, one form per variant:
// A "The cut" (log lines as a diff hunk), B "Who did what" (one line per model), C "Time lanes" (one lane per agent thread).

import type { CSSProperties } from "react";
import { CornerDownRight, Shuffle } from "lucide-react";
import { Hint } from "../scores";
import { clock, tok, type Lane, type Reroute, type Segment } from "./data";
import { EchoGlyph, type Variant } from "./variants";

export function TrialStory({ variant, route }: { variant: Variant; route: Reroute | undefined }) {
  if (!route) return null;
  if (variant === "a") return <TheCut route={route} />;
  if (variant === "b") return <WhoDidWhat route={route} />;
  if (variant === "c") return <TimeLanes route={route} />;
  return null;
}

// "Checks on Opus 4.8's report" above the Gate and Judgment groups, when another model wrote the graded file.
export function ChecksAuthor({ variant, route }: { variant: Variant; route: Reroute | undefined }) {
  if (variant !== "b" || !route?.reportBy) return null;
  return <h3 className="checks-author">{`Checks on ${route.reportBy}'s report`}</h3>;
}

function Totals({ route }: { route: Reroute }) {
  return <p className="reroute-totals">{route.totals.map((total) =>
    <span key={total.model}><b>{total.model}</b> {total.steps} steps · {tok(total.tokens)} tok</span>)}</p>;
}

// ---- A: The cut ----

const signs = { " ": " ", "-": "−", "+": "+" } as const;

function TheCut({ route }: { route: Reroute }) {
  return <section className="reroute-cut" aria-label="Where the trial was rerouted">
    <p className="reroute-head"><Shuffle size={14} aria-hidden="true" />{route.headline}</p>
    {route.hunks.map((hunk) => <div key={hunk.head} className="diff-hunk">
      <p className="hunk-head">@@ {hunk.head} @@</p>
      <div className="hunk-lines">{hunk.lines.map((line, index) => line.step === undefined
        ? <div key={index} className="hunk-line hunk-text" data-sign={line.sign}><span className="hunk-sign" /><span className="hunk-message">{line.detail}</span></div>
        : <div key={index} className="hunk-line" data-sign={line.sign}>
          <span className="hunk-sign">{signs[line.sign]}</span>
          <span className="hunk-step">{line.step}</span><span className="hunk-time">{clock(line.at ?? 0)}</span>
          <span className="hunk-model">{line.model}</span><span className="hunk-tool">{line.tool}</span>
          <span className="hunk-detail">{line.detail}</span>
          {line.note && <><span className="hunk-sign" /><span className="hunk-note">{line.note}</span></>}
        </div>)}</div>
    </div>)}
    <Totals route={route} />
  </section>;
}

// ---- B: Who did what ----

function WhoDidWhat({ route }: { route: Reroute }) {
  return <section className="who-did-what">
    <h3>Who did what</h3>
    <ol>{route.who.map((line) => <li key={`${line.model}-${line.role}`} data-rerouted={line.rerouted || undefined}>
      <b className="who-model">{line.rerouted && <CornerDownRight size={12} aria-hidden="true" />}{line.model}</b>
      <span className="who-role">{line.role}</span>
      <span className="who-time">{clock(line.from)}–{clock(line.to)}</span>
      <span className="who-spend">{line.steps} steps · {tok(line.tokens)} tok</span>
      <p className="who-did">{line.did}</p>
    </li>)}</ol>
  </section>;
}

// ---- C: Time lanes ----

const at = (seconds: number, end: number) => `${Math.min(100, Math.max(0, seconds / end * 100)).toFixed(3)}%`;

function ticks(end: number): number[] {
  // Every five minutes, dropping any that would crowd the end label.
  const marks: number[] = [];
  for (let value = 300; value < end * 0.88; value += 300) marks.push(value);
  return marks;
}

function SegmentBar({ lane, segment, end }: { lane: Lane; segment: Segment; end: number }) {
  const lines = [`${segment.model} · ${lane.role}`, `${clock(segment.from)}–${clock(segment.to)}`, `${segment.steps} steps · ${tok(segment.tokens)} tok`];
  return <Hint text={lines}><span className="lane-segment" data-kind={segment.kind} tabIndex={0} role="img" aria-label={lines.join(", ")}
    style={{ left: at(segment.from, end), width: at(segment.to - segment.from, end) } as CSSProperties}>
    <span className="lane-label">{segment.model}</span></span></Hint>;
}

function TimeLanes({ route }: { route: Reroute }) {
  const { end } = route;
  return <section className="time-lanes" aria-label="Agent threads over time">
    <div className="lanes">
      <div className="lane-row lane-axis-row"><span aria-hidden="true" /><div className="lane-axis" aria-hidden="true">
        <span style={{ left: "0%" }} data-edge="start">0:00</span>
        {ticks(end).map((value) => <span key={value} style={{ left: at(value, end) }}>{clock(value)}</span>)}
        <span style={{ left: "100%" }} data-edge="end">{clock(end)}</span>
      </div></div>
      {route.lanes.map((lane) => <div key={lane.name} className="lane-row">
        <span className="lane-name">{lane.name}</span>
        <div className="lane-track">
          {ticks(end).map((value) => <span key={value} className="lane-grid" style={{ left: at(value, end) }} aria-hidden="true" />)}
          {lane.segments.map((segment) => <SegmentBar key={segment.from} lane={lane} segment={segment} end={end} />)}
          {lane.marks.map((mark) => <span key={mark.at} className="lane-mark" data-kind={mark.kind} data-edge={mark.at >= end * 0.99 ? "end" : undefined}
            style={{ left: at(mark.at, end) }} aria-hidden="true">{mark.kind === "stop" ? "✕" : "▮"}</span>)}
        </div>
      </div>)}
    </div>
    <ul className="lane-key">{route.events.map((event) => <li key={event.text}>
      <span className="lane-key-glyph" data-kind={event.glyph} aria-hidden="true">{event.glyph === "switch" ? <EchoGlyph size={12} /> : event.glyph === "stop" ? "✕" : "▮"}</span>
      <span className="lane-key-time">{event.at.map(clock).join(", ")}</span><span>{event.text}</span>
    </li>)}</ul>
    <Totals route={route} />
  </section>;
}
