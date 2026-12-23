"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type PointerEvent } from "react";
import type { BoardData } from "../src/board";
import { isTaskDetail, taskDetailPath, withTaskDetail, type TaskDetail } from "../src/payload";

// The detail files every drawer shares: each one loaded, and each request in flight. A failure is not shared. Only the
// drawer that asked shows it, so a request that fails after its drawer closes leaves nothing behind for the next one.
const loaded = new Map<string, TaskDetail>();
const pending = new Map<string, Promise<TaskDetail>>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

// The file is gone, which happens when the page comes from an older build. Only a reload helps then.
export class StaleDetail extends Error {}

// One request per file. Only a task's details are cached, so after a failure or a file that is not one, the next
// try fetches again.
export function loadTaskDetail(path: string): Promise<TaskDetail> {
  const done = loaded.get(path);
  if (done) return Promise.resolve(done);
  let request = pending.get(path);
  if (!request) {
    request = fetch(path).then(async (response) => {
      if (response.status === 404) throw new StaleDetail(`${path}: HTTP 404`);
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      const detail: unknown = await response.json();
      if (!isTaskDetail(detail)) throw new Error(`${path}: not a task's details`);
      loaded.set(path, detail);
      for (const listener of listeners) listener();
      return detail;
    }).finally(() => { pending.delete(path); });
    pending.set(path, request);
  }
  return request;
}

// The file with a task's details. Undefined on a board that carries its details already.
export function detailPath(data: BoardData, id: string): string | undefined {
  const hash = data.lazyDetails ? data.evaluations[id]?.detailHash : undefined;
  return hash === undefined ? undefined : taskDetailPath(id, hash);
}

// Fetches a task's details before the reader opens it. A drawer that opens meanwhile shares the request and shows its
// failure. With no drawer open, a failure stays silent and the next try fetches again.
export function prefetchTaskDetail(path: string | undefined) {
  if (path !== undefined) loadTaskDetail(path).catch(() => {});
}

// The task under the pointer or focus. Its file loads after a short rest there, so crossing the table fetches nothing.
let resting: { path: string; timer: ReturnType<typeof setTimeout> } | undefined;
export function prefetchAfterRest(path: string | undefined) {
  if (path === resting?.path) return;
  clearTimeout(resting?.timer);
  resting = path === undefined ? undefined : { path, timer: setTimeout(() => prefetchTaskDetail(path), 60) };
}
// A mouse press is a click on its way. A touch may be the start of a scroll, so it waits like a hover does, and the
// browser ends the touch (pointerleave) when the scroll starts.
export const prefetchOnPress = (path: string | undefined, { pointerType }: Pick<PointerEvent, "pointerType">) =>
  pointerType === "touch" ? prefetchAfterRest(path) : prefetchTaskDetail(path);

export const prefetchHandlers = (path: string | undefined) => ({
  onPointerEnter: () => prefetchAfterRest(path),
  onPointerLeave: () => prefetchAfterRest(undefined),
  onFocus: () => prefetchAfterRest(path),
  onPointerDown: (event: PointerEvent) => prefetchOnPress(path, event),
});

export type DetailState = "ready" | "loading" | "failed" | "stale";

// The board with the shown task's details put back. A board built with its details needs no request.
// `open` is false while the drawer slides out: it keeps what it shows and asks for nothing. `run` is the trial in view.
export function useTaskDetail(data: BoardData, id: string | undefined, { open = true, run }: { open?: boolean; run?: number } = {}):
  { data: BoardData; state: DetailState; retry: () => void } {
  const path = id === undefined ? undefined : detailPath(data, id);
  const read = () => path === undefined ? undefined : loaded.get(path);
  const detail = useSyncExternalStore(subscribe, read, read);
  const [attempt, setAttempt] = useState(0);
  // The failure of this drawer's latest request, kept only while the same file, trial, and attempt are open. The task's
  // own view shows no failure, so opening a trial after one tries again.
  const [failure, setFailure] = useState<{ request: string; state: "failed" | "stale" }>();
  // A task that closes and opens again starts a fresh request, even before the drawer has slid out, so it drops the
  // old failure.
  const opened = open ? path : undefined;
  const [prevOpened, setPrevOpened] = useState(opened);
  if (prevOpened !== opened) {
    setPrevOpened(opened);
    if (opened !== undefined) setFailure(undefined);
  }
  const request = `${path}#${run}#${attempt}`;
  useEffect(() => {
    if (opened === undefined) return;
    let cancelled = false;
    loadTaskDetail(opened).catch((error: unknown) => {
      if (!cancelled) setFailure({ request, state: error instanceof StaleDetail ? "stale" : "failed" });
    });
    return () => { cancelled = true; };
  }, [opened, request]);
  const merged = useMemo(() => path !== undefined && detail ? withTaskDetail(data, id!, detail) : data, [path, data, id, detail]);
  const retry = () => setAttempt((value) => value + 1);
  if (path === undefined) return { data, state: data.lazyDetails && id !== undefined ? "stale" : "ready", retry };
  if (detail) return merged ? { data: merged, state: "ready", retry } : { data, state: "stale", retry };
  return { data, state: failure?.request === request ? failure.state : "loading", retry };
}

export function DetailProblem({ state, onRetry }: { state: "failed" | "stale"; onRetry: () => void }) {
  if (state === "stale") return <p className="detail-status" role="alert">This page is out of date.{" "}
    <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload</button></p>;
  return <p className="detail-status" role="alert">Could not load the checks. <button type="button" className="text-link" onClick={onRetry}>Try again</button></p>;
}
