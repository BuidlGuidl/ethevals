"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

// Loads the static site's data files (src/payload.ts). Each file is named by a hash of its content, so one that loaded
// stays good for as long as the page is open.

// The file is gone, which happens when the page comes from an older build. Only a reload helps then.
export class StaleFile extends Error {}

export interface FileStore<T> {
  load: (path: string) => Promise<T>;
  read: (path: string | undefined) => T | undefined;
  subscribe: (listener: () => void) => () => void;
}

// The files of one kind: each one loaded, and each request in flight. `parse` gives null for anything else. A failure is
// not shared. Only the view that asked shows it, so a request that fails after its view closes leaves nothing behind.
export function fileStore<T>(parse: (value: unknown) => T | null): FileStore<T> {
  const loaded = new Map<string, T>();
  const pending = new Map<string, Promise<T>>();
  const listeners = new Set<() => void>();
  return {
    read: (path) => path === undefined ? undefined : loaded.get(path),
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // One request per file. Only a file that parses is kept, so after a failure the next try fetches again.
    load(path) {
      const done = loaded.get(path);
      if (done) return Promise.resolve(done);
      let request = pending.get(path);
      if (!request) {
        request = fetch(path).then(async (response) => {
          if (response.status === 404) throw new StaleFile(`${path}: HTTP 404`);
          if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
          const file = parse(await response.json());
          if (!file) throw new Error(`${path}: not the expected file`);
          loaded.set(path, file);
          for (const listener of listeners) listener();
          return file;
        }).finally(() => { pending.delete(path); });
        pending.set(path, request);
      }
      return request;
    },
  };
}

export type FileState = "ready" | "loading" | "failed" | "stale";

// The file at `path`. No path means there is nothing to load. While `open` is false, the view keeps what it shows and asks
// for nothing. `view` names what it shows: moving to another view drops the last failure.
export function useFile<T>(store: FileStore<T>, path: string | undefined, { open = true, view = "" }: { open?: boolean; view?: string } = {}):
  { file: T | undefined; state: FileState; retry: () => void } {
  const read = () => store.read(path);
  const file = useSyncExternalStore(store.subscribe, read, read);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<"failed" | "stale">();
  // Opening a file, moving to another view, and trying again each start a fresh request, so each drops the last failure.
  // That holds for a task that opens again before its drawer has slid out, and for a trial the reader comes back to.
  const opened = open ? path : undefined;
  const request = opened === undefined ? undefined : `${opened}#${view}#${attempt}`;
  const [prevRequest, setPrevRequest] = useState(request);
  if (prevRequest !== request) {
    setPrevRequest(request);
    if (request !== undefined) setFailure(undefined);
  }
  useEffect(() => {
    if (opened === undefined) return;
    let cancelled = false;
    store.load(opened).catch((error: unknown) => {
      if (!cancelled) setFailure(error instanceof StaleFile ? "stale" : "failed");
    });
    return () => { cancelled = true; };
  }, [store, opened, request]);
  return { file, state: path === undefined || file ? "ready" : failure ?? "loading", retry: () => setAttempt((value) => value + 1) };
}
