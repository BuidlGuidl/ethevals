"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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

export type DetailState = "ready" | "loading" | "failed" | "stale";

// The board with the open task's details put back. A board built with its details needs no request.
export function useTaskDetail(data: BoardData, id: string | undefined): { data: BoardData; state: DetailState; retry: () => void } {
  const hash = id === undefined || !data.lazyDetails ? undefined : data.evaluations[id]?.detailHash;
  const path = id !== undefined && hash !== undefined ? taskDetailPath(id, hash) : undefined;
  const read = () => path === undefined ? undefined : loaded.get(path);
  const detail = useSyncExternalStore(subscribe, read, read);
  const [attempt, setAttempt] = useState(0);
  // The failure of this drawer's latest request, kept only while the same file and attempt are open.
  const [failure, setFailure] = useState<{ request: string; state: "failed" | "stale" }>();
  // A drawer that stays open while its task closes and opens again starts a fresh request, so it drops the old failure.
  const [prevPath, setPrevPath] = useState(path);
  if (prevPath !== path) {
    setPrevPath(path);
    setFailure(undefined);
  }
  const request = `${path}#${attempt}`;
  useEffect(() => {
    if (path === undefined) return;
    let cancelled = false;
    loadTaskDetail(path).catch((error: unknown) => {
      if (!cancelled) setFailure({ request, state: error instanceof StaleDetail ? "stale" : "failed" });
    });
    return () => { cancelled = true; };
  }, [path, request]);
  const merged = useMemo(() => path !== undefined && detail ? withTaskDetail(data, id!, detail) : data, [path, data, id, detail]);
  const retry = () => setAttempt((value) => value + 1);
  if (path === undefined) return { data, state: data.lazyDetails && id !== undefined ? "stale" : "ready", retry };
  if (detail) return merged ? { data: merged, state: "ready", retry } : { data, state: "stale", retry };
  return { data, state: failure?.request === request ? failure.state : "loading", retry };
}

export function DetailStatus({ state, what, onRetry }: { state: Exclude<DetailState, "ready">; what: string; onRetry: () => void }) {
  if (state === "loading") return <p className="detail-status muted" role="status">Loading {what}…</p>;
  if (state === "stale") return <p className="detail-status" role="alert">This page is out of date.{" "}
    <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload</button></p>;
  return <p className="detail-status" role="alert">Could not load {what}. <button type="button" className="text-link" onClick={onRetry}>Try again</button></p>;
}
