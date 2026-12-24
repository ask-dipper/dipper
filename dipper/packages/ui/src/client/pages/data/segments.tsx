// The Data page's Segments: each filter the cube saves under a name, with which rows it keeps.
// A segment's name keeps the rows in it, and takes them back out, as its pill above the rows does.
import type { CubeSegment } from "@dipper/core/browser";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { ColumnSection } from "./section.tsx";
import { TypeIcon } from "./type-icon.tsx";

export interface SegmentToggle {
  /** The segments whose rows the page keeps now, by name. */
  readonly kept: ReadonlySet<string>;
  /** Keeps the rows in the segment, or stops keeping them. */
  readonly onToggle: (segment: CubeSegment) => void;
}

interface SegmentProps extends SegmentToggle {
  readonly segment: CubeSegment;
}

function Segment({ segment, kept, onToggle }: SegmentProps): ReactNode {
  const on = kept.has(segment.name);
  return (
    <li>
      <button
        type="button"
        aria-pressed={on}
        aria-label={segment.title}
        title={on ? "Show every row again" : "Keep only these rows"}
        onClick={() => {
          onToggle(segment);
        }}
        className={cn(
          "flex w-full flex-col gap-0.5 rounded-chip px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset",
          on ? "bg-selected" : "hover:bg-hover",
        )}
      >
        <span className="flex items-center gap-2">
          <TypeIcon type="segment" />
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-foreground">
            {segment.title}
          </span>
          {on ? (
            <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-foreground">
              <CheckIcon aria-hidden="true" className="size-3.5" />
              Kept
            </span>
          ) : null}
        </span>
        {segment.description === undefined ? null : (
          <span className="line-clamp-2 pl-[22px] text-[12.5px] text-fg-3">
            {segment.description}
          </span>
        )}
      </button>
    </li>
  );
}

export function Segments({
  segments,
  ...toggle
}: SegmentToggle & { segments: readonly CubeSegment[] }): ReactNode {
  return (
    <ColumnSection
      name="Segments"
      note="Choose one to keep only its rows, and again to show every row."
    >
      {segments.map((segment) => (
        <Segment key={segment.name} segment={segment} {...toggle} />
      ))}
    </ColumnSection>
  );
}
