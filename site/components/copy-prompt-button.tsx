"use client";

// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { runGuideUrl } from "../src/repo";

export function CopyPromptButton() {
  const [label, setLabel] = useState("Copy prompt");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(`Read ${runGuideUrl} and help me run ETH Evals locally.`);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLabel("Copy prompt"), 2400);
  }
  const Icon = label === "Copied" ? Check : label === "Copy failed" ? X : Copy;
  return <button type="button" className="button proto-copy" onClick={copy}>
    <Icon size={14} aria-hidden="true" /><span aria-live="polite">{label}</span>
  </button>;
}
