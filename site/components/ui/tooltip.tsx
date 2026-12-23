"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { cn } from "./utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;
// A tooltip that also opens and closes on click or tap. Radix closes an open tooltip on pointer down, and focus can open
// it before the click lands, so a tap flips the state it had when the pointer went down.
export function useTapTooltip() {
  const [open, setOpen] = useState(false);
  const openAtPress = useRef(false);
  return {
    root: { open, onOpenChange: setOpen },
    trigger: {
      onPointerDownCapture: () => { openAtPress.current = open; },
      onClick: (event: MouseEvent) => {
        event.preventDefault();
        // A click from the keyboard has no pointer press before it.
        setOpen(event.detail === 0 ? !open : !openAtPress.current);
      },
    },
  };
}
export function TooltipContent({ className, sideOffset = 6, collisionPadding = 16, ...props }: ComponentProps<typeof TooltipPrimitive.Content>) {
  return <TooltipPrimitive.Portal><TooltipPrimitive.Content sideOffset={sideOffset} collisionPadding={collisionPadding}
    className={cn("z-[60] max-w-[min(90vw,640px)] border border-border-strong bg-tint px-3 py-2 text-xs text-ink shadow-lg", className)} {...props} />
  </TooltipPrimitive.Portal>;
}
