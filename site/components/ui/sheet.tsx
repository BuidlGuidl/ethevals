"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "./utils";

export const Sheet = Dialog.Root;
export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;

export function SheetContent({ children, className, onPointerDownOutside, onInteractOutside, ...props }: ComponentProps<typeof Dialog.Content>) {
  // Allow clicking the prototype variant switcher without dismissing an open drawer.
  const ignoreProto = (event: { target: EventTarget | null; preventDefault: () => void }) => {
    if (event.target instanceof Element && event.target.closest(".proto-switcher")) event.preventDefault();
  };
  return <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-40 bg-black/65" />
    <Dialog.Content
      onPointerDownOutside={(event) => { ignoreProto(event); onPointerDownOutside?.(event); }}
      onInteractOutside={(event) => { ignoreProto(event); onInteractOutside?.(event); }}
      className={cn("sheet fixed inset-y-0 right-0 z-50 w-full overflow-y-auto border-l border-border bg-sheet p-6 shadow-2xl sm:max-w-[780px] sm:p-8", className)} {...props}>
      {children}
      <Dialog.Close className="sheet-close" aria-label="Close details"><X size={18} /></Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>;
}
