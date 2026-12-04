// The Metrics page's parts while they load, in the shape of what replaces them.
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Block, Shape } from "../../states/skeleton.tsx";
import { CARD } from "../../components/card-style.ts";

const ROWS = ["w-40", "w-32", "w-24", "w-36", "w-28", "w-32"];

/** Rows of an icon, a title, and a line of description. */
export function ListSkeleton(): ReactNode {
  return (
    <Shape className={cn(CARD, "flex flex-col divide-y overflow-hidden")}>
      {ROWS.map((width, index) => (
        <div key={index} className="flex items-center gap-3.5 px-5 py-3">
          <Block className="size-9 shrink-0 rounded-control" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Block className={cn("h-3.5", width)} />
            <Block className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </Shape>
  );
}

const FIELDS = ["w-40", "w-24", "w-52", "w-32"];

/** The details: an icon and title, the description, and a few labeled lines. */
export function DetailSkeleton({ framed = true }: { readonly framed?: boolean } = {}): ReactNode {
  return (
    <Shape className={cn(framed ? CARD : undefined, "flex flex-col gap-4", framed ? "p-5" : "")}>
      <div className="flex items-center gap-3">
        <Block className="size-11 shrink-0 rounded-control" />
        <Block className="h-5 w-36" />
      </div>
      <div className="flex flex-col gap-2">
        <Block className="h-3.5 w-full" />
        <Block className="h-3.5 w-3/4" />
      </div>
      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-3.5">
        {FIELDS.map((width) => (
          <div key={width} className="contents">
            <Block className="h-3 w-16" />
            <Block className={cn("h-3", width)} />
          </div>
        ))}
      </div>
    </Shape>
  );
}

/** Two terms, each a title and a line. */
export function TermsSkeleton(): ReactNode {
  return (
    <Shape className="flex flex-col divide-y">
      {["w-32", "w-24"].map((width) => (
        <div key={width} className="flex flex-col gap-1.5 px-5 py-3">
          <Block className={cn("h-3.5", width)} />
          <Block className="h-3 w-3/5" />
        </div>
      ))}
    </Shape>
  );
}
