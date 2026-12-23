import { createElement, type ComponentProps } from "react";
import { Detail as Drawer } from "../app/board";
import { TooltipProvider } from "../components/ui/tooltip";

// The drawer's contents under the page's one tooltip provider, as Results renders them.
export function Detail(props: ComponentProps<typeof Drawer>) {
  return createElement(TooltipProvider, null, createElement(Drawer, props));
}
