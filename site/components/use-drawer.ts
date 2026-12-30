"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { drawerDepth, onDrawerEntry, updateQuery } from "./url-state";

// Opens and closes a page's drawer through the URL's `d`, and remembers what opened it. `opens` says whether a link opens
// it, and `home` is the id of the section that takes the focus when nothing on the page opened the drawer.
export function useDrawer(opens: (query: URLSearchParams) => boolean, home: string) {
  const opener = useRef<HTMLElement | null>(null);
  // Set from Close or a step back until the browser has gone back, so a second key press cannot go back twice.
  const leaving = useRef<"drawer" | "step" | null>(null);
  // Listeners run in the order they were added. A layout effect adds this one before the drawer's own, which renders the
  // drawer and takes the focus.
  useLayoutEffect(() => {
    const moved = () => {
      const closed = leaving.current === "drawer";
      leaving.current = null;
      // A shared link opened the drawer on the page's own entry, so the link is still there after going back to it.
      if (closed && new URLSearchParams(window.location.search).has("d")) updateQuery({ d: null });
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
    // The page gave the drawer history entries of its own, so Close goes back past them instead of leaving them behind.
    if (onDrawerEntry()) { leaving.current = "drawer"; window.history.go(-drawerDepth()); }
    else updateQuery({ d: null });
  }, []);
  // Goes one view deeper in the open drawer, on a history entry of its own, so the browser's Back returns to this view.
  const deeper = useCallback((d: string) => { if (!leaving.current) updateQuery({ d }, true); }, []);
  // Returns from a deeper view. A shared link to that view has no entry before it, so `d` names where to go.
  const back = useCallback((d: string) => {
    if (leaving.current) return;
    if (onDrawerEntry()) { leaving.current = "step"; window.history.back(); }
    else updateQuery({ d });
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
  return { show, deeper, back, close, restoreFocus };
}
