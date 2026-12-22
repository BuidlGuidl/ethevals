"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { runGuidePath } from "../src/repo";

export const localRunPrompt = (origin: string, path = runGuidePath) =>
  `Read ${new URL(path, origin).href} and help me run ETH Evals locally.`;

export function CopyPromptButton({ path = runGuidePath, className = "copy-url-button", iconOnly = false }: {
  path?: string; className?: string; iconOnly?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(localRunPrompt(window.location.origin, path));
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 2000);
  };
  const label = status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy prompt";
  const iconSize = iconOnly ? 13 : 11;
  return <><button type="button" className={className} data-copied={status === "copied" ? "true" : undefined} onClick={copy}
    aria-label={iconOnly ? (status === "idle" ? "Copy prompt to run ETH Evals locally" : label) : undefined}
    title={iconOnly ? (status === "idle" ? "Copy prompt for your agent" : label) : undefined}>
    {status === "copied" ? <Check size={iconSize} aria-hidden="true" /> : <Copy size={iconSize} aria-hidden="true" />}
    {!iconOnly && label}
  </button><span className="sr-only" role="status" aria-live="polite">
    {status === "copied" ? "Copied prompt." : status === "failed" ? "Copy failed. Open the guide link directly." : ""}
  </span></>;
}
