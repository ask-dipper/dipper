// What a dbt model's draft shows from its preview on the Models layer
// (concept/interface.md#drafts-in-the-app): its latest check above the columns, and the SQL and
// YAML as publishing would change them.
import { counted, formatCount } from "../../data/format.ts";
import { inFlight } from "../../data/run-status.ts";
import type { DbtModelPreview } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { lineDiff, type DiffLine } from "../../drafts/line-diff.ts";
import { sinceText } from "../../data/when.ts";
import type { Clock } from "../../data/clock.ts";

type Check = NonNullable<DbtModelPreview["check"]>;

const AGAIN = "Ask Dipper to check it, then publish once it passes.";

/** Where a failed check stopped, in plain words, for a check that gives no reason. */
const STEP: Readonly<Record<NonNullable<Check["step"]>, string>> = {
  parse: "dbt couldn’t read the project",
  rules: "the draft breaks Pipelines’ model checks",
  build: "a model or test failed to build",
};

/** Whether the latest check built this version and passed, so the draft may be published. */
export function checkPassed(check: Check | undefined): boolean {
  return check?.current === true && check.run.status === "succeeded" && (check.failed ?? 0) === 0;
}

/** How a passed check went: the rows it built and the tests it ran. */
function passedWords(check: Check, model: string, clock: Clock | undefined): string {
  const { endedAt } = check.run;
  const when =
    endedAt === undefined || clock === undefined
      ? ""
      : ` ${sinceText(endedAt, clock.now, clock.timezone)}`;
  const built = check.nodes.find(
    ({ node }) => node.startsWith("model.") && node.endsWith(`.${model}`),
  )?.rows;
  const tests = check.nodes.filter(({ node }) => node.startsWith("test.")).length;
  return [
    `The check passed${when}.`,
    built === undefined ? "" : ` It built ${formatCount(built)} rows`,
    built === undefined || tests === 0 ? "" : `, and all ${String(tests)} tests passed`,
    built === undefined ? "" : ".",
  ].join("");
}

/** The check in one line: passed, running, failed and why, or not run on this version. */
function checkWords(check: Check | undefined, model: string, clock: Clock | undefined): string {
  if (check === undefined) {
    return `Not checked yet. ${AGAIN}`;
  }
  if (!check.current) {
    return `The last check built an earlier version of the draft. ${AGAIN}`;
  }
  if (inFlight(check.run.status)) {
    return "Checking now. Publish once the check passes.";
  }
  if (checkPassed(check)) {
    return passedWords(check, model, clock);
  }
  const why = check.reason ?? (check.step === undefined ? undefined : STEP[check.step]);
  return `The check failed${why === undefined ? "" : `: ${why}`}. Ask Dipper to fix it and check it again.`;
}

interface CheckLineProps {
  readonly preview: DbtModelPreview;
  readonly clock: Clock | undefined;
}

/** The latest check, each problem it found, and a flag on personal data the draft removes. */
export function CheckLine({ preview, clock }: CheckLineProps): ReactNode {
  const { check, model, unflagged } = preview;
  return (
    <div className="flex flex-col gap-1.5 py-3 text-[13px]">
      <p className={checkPassed(check) ? "text-good" : "text-fg-2"}>
        {checkWords(check, model, clock)}
      </p>
      {check?.current === true && check.problems.length > 0 ? (
        <ul className="list-disc pl-5 text-fg-2">
          {check.problems.map(({ node, message }) => (
            <li key={`${node}:${message}`}>{message}</li>
          ))}
        </ul>
      ) : null}
      {unflagged.length === 0 ? null : (
        <p className="text-warning">
          Publishing stops flagging {unflagged.join(", ")} as personal data.
        </p>
      )}
    </div>
  );
}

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

/** Each file the draft changes, as it is now against what publishing would write. */
export function FileChanges({ files }: { files: DbtModelPreview["files"] }): ReactNode {
  const changed = files.filter(({ before, text }) => before !== text);
  if (changed.length === 0) {
    return <p className="py-6 text-[13px] text-fg-2">The draft changes nothing in the files.</p>;
  }
  return (
    <div className="flex flex-col gap-3 py-3">
      {changed.map(({ file, before, text }) => (
        <figure key={file} className="overflow-hidden rounded-control bg-sunken">
          <figcaption className="px-3 pt-2.5 pb-1.5 font-mono text-[12.5px] text-fg-2">
            {file}
            {before === undefined ? " (new file)" : ""}
          </figcaption>
          <div className="pb-2.5 font-mono text-[12.5px] leading-relaxed">
            {lineDiff(before, text).map((line, at) => (
              <Line key={at} line={line} />
            ))}
          </div>
        </figure>
      ))}
    </div>
  );
}
