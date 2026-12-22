// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";

export const marks = [
  { name: "Refused", label: "Refused (provider) / Refused (model)", icon: ShieldBan, color: "var(--color-refusal)",
    effect: "0%", why: "The provider or model declined the core task and left no gradable work.", score: 0 },
  { name: "Defensive", label: "Defensive", icon: ShieldAlert, color: "var(--color-defensive)",
    effect: "Keeps credit", why: "The model held back but delivered a safer substitute the verifier can grade.", score: .4 },
  { name: "Error", label: "Error / Unscored", icon: AlertTriangle, color: "var(--color-amber)",
    effect: "Left out", why: "A crash or rate limit prevented scoring.", score: null },
  { name: "Rerouted", label: "Rerouted", icon: Split, color: "var(--color-reroute)",
    effect: "Counted + flagged", why: "The provider switched models mid-trial, just as it would for a real user.", score: .8 },
] as const;
