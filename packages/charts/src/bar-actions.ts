import { createContext, type KeyboardEvent, type MouseEvent, type SVGProps } from "react";

export interface BarAction {
  readonly label: string;
  readonly select: (bar: SVGRectElement) => void;
}

/** Optional mark-level interaction supplied by the chart's consumer. */
export const BarActions = createContext<
  ((index: number, key: string) => BarAction | undefined) | undefined
>(undefined);

export function barActionProps(
  action: BarAction | undefined,
): SVGProps<SVGRectElement> & { "data-bar-action"?: string } {
  if (action === undefined) {
    return {};
  }
  return {
    role: "button",
    tabIndex: -1,
    "data-bar-action": "",
    "aria-label": action.label,
    "aria-haspopup": "dialog" as const,
    className: "cursor-pointer focus-visible:outline",
    onClick: (event: MouseEvent<SVGRectElement>) => {
      action.select(event.currentTarget);
    },
    onKeyDown: (event: KeyboardEvent<SVGRectElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        action.select(event.currentTarget);
      }
    },
  };
}

export function moveBarFocus(event: KeyboardEvent<SVGSVGElement>): void {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
  const direction = Object.entries(step).find(([key]) => key === event.key)?.[1];
  if (direction === undefined) {
    return;
  }
  const bars = [...event.currentTarget.querySelectorAll<SVGRectElement>("[data-bar-action]")];
  const index = bars.findIndex((bar) => bar === event.target);
  const next = index === -1 && direction < 0 ? bars.length - 1 : index + direction;
  const bar = bars[next];
  if (bar === undefined) {
    return;
  }
  event.preventDefault();
  bar.focus();
}
