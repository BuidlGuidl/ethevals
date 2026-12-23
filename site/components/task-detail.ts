"use client";

import { useMemo, type PointerEvent } from "react";
import type { BoardData } from "../src/board";
import { cellAt, isTaskDetail, withTaskDetail, type CellPlace, type TaskDetail } from "../src/payload";
import { fileStore, useFile, type FileState } from "./data-file";

// One model's trial details on one task, shared by every drawer.
export const trialDetails = fileStore<TaskDetail>((value) => isTaskDetail(value) ? value : null);

// Fetches trial details before the reader opens them. A drawer that opens meanwhile shares the request and shows its
// failure. With no drawer open, a failure stays silent and the next try fetches again.
export function prefetchTaskDetail(path: string | undefined) {
  if (path !== undefined) trialDetails.load(path).catch(() => {});
}

// The score under the pointer or focus. Its file loads after a short rest there, so crossing the table fetches nothing.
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

// The board with the shown trials' details put back. A board built from rows has them already and needs no request.
// `open` is false while the drawer slides out: it keeps what it shows and asks for nothing. `view` names the trial it shows.
export function useTaskDetail(data: BoardData, { mode, key, id }: Omit<CellPlace, "id"> & { id: string | undefined }, options: { open?: boolean; view?: string }):
  { data: BoardData; state: FileState; retry: () => void } {
  const { file, state, retry } = useFile(trialDetails, id === undefined ? undefined : cellAt(data, { mode, id, key })?.detailPath, options);
  const merged = useMemo(() => file && id !== undefined ? withTaskDetail(data, { mode, id, key }, file) : data, [data, mode, id, key, file]);
  return merged ? { data: merged, state, retry } : { data, state: "stale", retry };
}
