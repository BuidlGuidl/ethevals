"use client";

import type { FileState } from "./data-file";

// `what` names what is missing, as in "the checks".
export function FileProblem({ state, what, onRetry }: { state: "failed" | "stale"; what: string; onRetry: () => void }) {
  if (state === "stale") return <p className="detail-status" role="alert">This page is out of date.{" "}
    <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload</button></p>;
  return <p className="detail-status" role="alert">Could not load {what}. <button type="button" className="text-link" onClick={onRetry}>Try again</button></p>;
}

export function FileStatus({ state, what, onRetry }: { state: FileState; what: string; onRetry: () => void }) {
  return state === "failed" || state === "stale" ? <FileProblem state={state} what={what} onRetry={onRetry} />
    : <p className="detail-status muted" role="status">Loading {what}…</p>;
}
