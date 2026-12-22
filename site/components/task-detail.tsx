"use client";

import { useEffect, useMemo, useState } from "react";
import type { BoardData } from "../src/board";
import { taskDetailPath, withTaskDetail, type TaskDetail } from "../src/payload";

const requests = new Map<string, Promise<TaskDetail>>();
const loaded = new Map<string, TaskDetail>();

// One request per task. A failed request is forgotten, so the next try fetches again.
export function loadTaskDetail(id: string): Promise<TaskDetail> {
  let request = requests.get(id);
  if (!request) {
    request = fetch(taskDetailPath(id)).then(async (response) => {
      if (!response.ok) throw new Error(`${taskDetailPath(id)}: HTTP ${response.status}`);
      const detail = await response.json() as TaskDetail;
      loaded.set(id, detail);
      return detail;
    });
    request.catch(() => requests.delete(id));
    requests.set(id, request);
  }
  return request;
}

export type DetailState = "ready" | "loading" | "failed";

// The board with the open task's details put back. A board built with its details needs no request.
export function useTaskDetail(data: BoardData, id: string | undefined): { data: BoardData; state: DetailState; retry: () => void } {
  const needed = data.lazyDetails === true && id !== undefined;
  const [result, setResult] = useState<{ id: string; detail?: TaskDetail; attempt: number }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed || loaded.has(id)) return;
    let live = true;
    loadTaskDetail(id).then((detail) => { if (live) setResult({ id, detail, attempt }); },
      () => { if (live) setResult({ id, attempt }); });
    return () => { live = false; };
  }, [needed, id, attempt]);
  const detail = id === undefined ? undefined : loaded.get(id) ?? (result?.id === id ? result.detail : undefined);
  const merged = useMemo(() => needed && detail ? withTaskDetail(data, id, detail) : data, [needed, data, id, detail]);
  const state: DetailState = !needed || detail ? "ready" : result?.id === id && result.attempt === attempt ? "failed" : "loading";
  return { data: merged, state, retry: () => setAttempt((value) => value + 1) };
}

export function DetailStatus({ state, what, onRetry }: { state: Exclude<DetailState, "ready">; what: string; onRetry: () => void }) {
  return state === "loading"
    ? <p className="detail-status muted" role="status">Loading {what}…</p>
    : <p className="detail-status" role="alert">Could not load {what}. <button type="button" className="text-link" onClick={onRetry}>Try again</button></p>;
}
