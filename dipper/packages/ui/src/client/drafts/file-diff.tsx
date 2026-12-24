// One file a draft changes, line by line: a model's SQL and YAML, and a custom component's code.
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { counted } from "../data/format.ts";
import { lineDiff, type DiffLine } from "./line-diff.ts";

const LINE_LOOK: Readonly<Record<"same" | "removed" | "added", string>> = {
  same: "",
  removed: "bg-bad-bg",
  added: "bg-good-bg",
};
const SIGN = { same: " ", removed: "-", added: "+" } as const;

function Line({ line }: { line: DiffLine }): ReactNode {
  if (line.change === "folded") {
    return <div className="px-3 py-0.5 text-fg-3">⋯ {counted(line.count, "unchanged line")}</div>;
  }
  return (
    <div className={cn("px-3 whitespace-pre-wrap", LINE_LOOK[line.change])}>
      <span aria-hidden className="mr-3 inline-block w-2 text-fg-3 select-none">
        {SIGN[line.change]}
      </span>
      <span className="sr-only">{line.change === "same" ? "" : `${line.change}: `}</span>
      {line.text}
    </div>
  );
}

/** More lines than this take too long to compare in the browser. */
const MOST_LINES = 3000;

const longerThan = (text: string | undefined): boolean =>
  (text?.split("\n").length ?? 0) > MOST_LINES;

interface FileDiffProps {
  readonly file: string;
  /** The published text. Undefined for a new file. */
  readonly before: string | undefined;
  readonly after: string;
}

export function FileDiff({ file, before, after }: FileDiffProps): ReactNode {
  return (
    <figure className="overflow-hidden rounded-control bg-sunken">
      <figcaption className="px-3 pt-2.5 pb-1.5 font-mono text-[12.5px] text-fg-2">
        {file}
        {before === undefined ? " (new file)" : ""}
      </figcaption>
      <div className="pb-2.5 font-mono text-[12.5px] leading-relaxed">
        {longerThan(before) || longerThan(after) ? (
          <p className="px-3 text-fg-3">This file is too long to compare here.</p>
        ) : (
          lineDiff(before, after).map((line, at) => <Line key={at} line={line} />)
        )}
      </div>
    </figure>
  );
}
