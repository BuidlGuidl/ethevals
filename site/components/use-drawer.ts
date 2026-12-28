"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { onDrawerEntry, updateQuery } from "./url-state";

// Opens and closes a page's drawer through the URL's `d`, and remembers what opened it. `opens` says whether a link opens
// it, and `home` is the id of the section that takes the focus when nothing on the page opened the drawer.
export function useDrawer(opens: (query: URLSearchParams) => boolean, home: string) {
  const opener = useRef<HTMLElement | null>(null);
  // Set from Close until the browser has gone back, so a second key press cannot go back twice.
  const leaving = useRef(false);
  // Listeners run in the order they were added. A layout effect adds this one before the drawer's own, which renders the
  // drawer and takes the focus.
  useLayoutEffect(() => {
    const moved = () => {
      leaving.current = false;
      // Forward opens the drawer again. Focus is still on the page then, usually on the score that opened it before.
      const active = document.activeElement;
      if (!opener.current && active !== document.body && new URLSearchParams(window.location.search).has("d")) opener.current = active as HTMLElement | null;
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  const show = useCallback((d: string) => {
    if (leaving.current) return;
    const query = new URLSearchParams(window.location.search);
    const opening = !opens(query);
    if (opening) opener.current = document.activeElement as HTMLElement | null;
    updateQuery({ d }, opening);
  }, [opens]);
  const close = useCallback(() => {
    if (leaving.current) return;
    // The page gave the drawer a history entry of its own, so Close goes back instead of leaving it behind.
    if (onDrawerEntry()) { leaving.current = true; window.history.back(); }
    else updateQuery({ d: null });
  }, []);
  // `landed` is false when the drawer closed by itself, before it had anything to show. The reader keeps their place then.
  const restoreFocus = useCallback((event: Event, landed: boolean) => {
    event.preventDefault();
    // A shared link has no opener, and a filter can remove it.
    const target = opener.current?.isConnected && opener.current !== document.body ? opener.current
      : landed ? document.getElementById(home) : null;
    opener.current = null;
    target?.focus({ preventScroll: true });
  }, [home]);
  return { show, close, restoreFocus };
}
