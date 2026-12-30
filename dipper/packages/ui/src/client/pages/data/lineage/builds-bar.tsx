// Under Lineage's controls in the Refresh and Execution time views: how far back they look, the
// project's runs in one line, and what is missing from them.
import type { LineageBuilds } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Segmented } from "../../../components/segmented.tsx";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { zoneWords, summaryWords } from "./build-words.ts";
import { BUILD_RANGES, type BuildsRead } from "./builds.ts";
import type { Explorer } from "./use-explorer.ts";

/** When the oldest run counted was asked for, where there were more than fit. */
function oldestRun(
  { truncated, runs, timezone }: LineageBuilds,
  clock: Clock | undefined,
): string | undefined {
  const first = truncated ? runs.at(-1)?.askedAt : undefined;
  return first === undefined || clock === undefined
    ? undefined
    : formatAsOf(first, timezone, clock.now);
}

function Said({ explorer, load }: { readonly explorer: Explorer } & Pick<BuildsRead, "load">) {
  const { index, show, clock } = explorer;
  if (load.state === "failed") {
    return (
      <p role="alert" className="text-bad">
        Couldn’t read the builds. {load.message}{" "}
        {load.retry === undefined ? null : (
          <button type="button" className="font-medium underline" onClick={load.retry}>
            Try again
          </button>
        )}
      </p>
    );
  }
  if (index === undefined) {
    return <p>Reading builds…</p>;
  }
  const { answer } = index;
  const oldest = oldestRun(answer, clock);
  return (
    <>
      {answer.runs.length === 0 ? null : (
        <p className="tabular-nums">
          {summaryWords(index, show)} · {zoneWords(answer.timezone)}
        </p>
      )}
      {answer.gap === undefined ? null : <p className="basis-full">{answer.gap}</p>}
      {oldest === undefined ? null : (
        <p className="basis-full">
          There were more project runs than fit, so these numbers start at {oldest}.
        </p>
      )}
    </>
  );
}

export function BuildsBar({
  explorer,
  builds: { load, range, setRange },
}: {
  readonly explorer: Explorer;
  readonly builds: BuildsRead;
}): ReactNode {
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-caption text-fg-2">
      <Segmented
        look="range"
        label="How far back to look"
        value={range.key}
        onChange={(key) => {
          const next = BUILD_RANGES.find((each) => each.key === key);
          if (next !== undefined) {
            setRange(next);
          }
        }}
        choices={BUILD_RANGES.map(({ key, word }) => ({ value: key, label: `Last ${word}` }))}
      />
      <Said explorer={explorer} load={load} />
    </div>
  );
}
