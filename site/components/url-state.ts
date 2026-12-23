"use client";
import { useMemo, useSyncExternalStore } from "react";
function subscribe(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("board-url", callback);
  return () => { window.removeEventListener("popstate", callback); window.removeEventListener("board-url", callback); };
}
// Static export avoids useSearchParams, which needs a Suspense boundary.
// The server snapshot is empty on purpose; the client reads the URL after hydration.
export function useQuery() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return useMemo(() => new URLSearchParams(search), [search]);
}
// One query value. A component that reads one key renders again only when that key changes.
export function useQueryParam(key: string): string | null {
  return useSyncExternalStore(subscribe, () => new URLSearchParams(window.location.search).get(key), () => null);
}
// The query string cut down to some keys, in the order given.
export function pickQuery(search: string, keys: readonly string[]): string {
  const all = new URLSearchParams(search), kept = new URLSearchParams();
  for (const key of keys) {
    const value = all.get(key);
    if (value !== null) kept.set(key, value);
  }
  return kept.toString();
}
// Several query values. The result stays the same object until one of them changes.
export function useQuerySlice(...keys: string[]): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => pickQuery(window.location.search, keys), () => "");
  return useMemo(() => new URLSearchParams(search), [search]);
}
export function updateQuery(values: Record<string, string | null>, push = false) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) url.searchParams.delete(key); else url.searchParams.set(key, value);
  }
  window.history[push ? "pushState" : "replaceState"](null, "", url);
  window.dispatchEvent(new Event("board-url"));
}
