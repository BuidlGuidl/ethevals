"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { BoardData } from "../src/board";
import { isTaskDetail, taskDetailPath, withTaskDetail, type TaskDetail } from "../src/payload";

// Each detail file's state, shared by every drawer. "stale" means the file is gone or disagrees with the page,
// which happens when the page comes from an older build. Only a reload helps then.
type Entry = { state: "loading" } | { state: "ready"; detail: TaskDetail } | { state: "failed" | "stale" };

const entries = new Map<string, Entry>();
const requests = new Map<string, Promise<TaskDetail>>();
const listeners = new Set<() => void>();
const publish = (path: string, entry: Entry | undefined) => {
  if (entry) entries.set(path, entry); else entries.delete(path);
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

class StaleDetail extends Error {}

// One request per file. A failed request is forgotten, so the next try fetches again. A file that is not a task's
// details counts as failed and is never cached.
export function loadTaskDetail(path: string): Promise<TaskDetail> {
  let request = requests.get(path);
  if (!request) {
    publish(path, { state: "loading" });
    request = fetch(path).then(async (response) => {
      if (response.status === 404) throw new StaleDetail(`${path}: HTTP 404`);
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      const detail: unknown = await response.json();
      if (!isTaskDetail(detail)) throw new Error(`${path}: not a task's details`);
      publish(path, { state: "ready", detail });
      return detail;
    }).catch((error: unknown) => {
      requests.delete(path);
      publish(path, { state: error instanceof StaleDetail ? "stale" : "failed" });
      throw error;
    });
    requests.set(path, request);
  }
  return request;
}

export type DetailState = "ready" | "loading" | "failed" | "stale";

// The board with the open task's details put back. A board built with its details needs no request.
export function useTaskDetail(data: BoardData, id: string | undefined): { data: BoardData; state: DetailState; retry: () => void } {
  const hash = id === undefined || !data.lazyDetails ? undefined : data.evaluations[id]?.detailHash;
  const path = id !== undefined && hash !== undefined ? taskDetailPath(id, hash) : undefined;
  const read = () => path === undefined ? undefined : entries.get(path);
  const entry = useSyncExternalStore(subscribe, read, read);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (path === undefined) return;
    loadTaskDetail(path).catch(() => {});
    // A failure is shown only while its drawer stays open, so reopening the task or trying again starts at "Loading".
    return () => { if (entries.get(path)?.state === "failed") publish(path, undefined); };
  }, [path, attempt]);
  const detail = entry?.state === "ready" ? entry.detail : undefined;
  const merged = useMemo(() => path !== undefined && detail ? withTaskDetail(data, id!, detail) : data, [path, data, id, detail]);
  const retry = () => setAttempt((value) => value + 1);
  if (path === undefined) return { data, state: data.lazyDetails && id !== undefined ? "stale" : "ready", retry };
  if (detail) return merged ? { data: merged, state: "ready", retry } : { data, state: "stale", retry };
  return { data, state: entry?.state === "failed" || entry?.state === "stale" ? entry.state : "loading", retry };
}

export function DetailStatus({ state, what, onRetry }: { state: Exclude<DetailState, "ready">; what: string; onRetry: () => void }) {
  if (state === "loading") return <p className="detail-status muted" role="status">Loading {what}…</p>;
  if (state === "stale") return <p className="detail-status" role="alert">This page is out of date.{" "}
    <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload</button></p>;
  return <p className="detail-status" role="alert">Could not load {what}. <button type="button" className="text-link" onClick={onRetry}>Try again</button></p>;
}
