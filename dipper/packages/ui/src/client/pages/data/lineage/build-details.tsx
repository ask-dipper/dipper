// Under the picked item in Lineage's Refresh and Execution time views: what is set to refresh it,
// what its builds did, its timeline, and one build's own record.
import type { LineageNode, ModelAttempt, ModelBuilds } from "@dipper/core/browser";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { StatusChip } from "../../../components/status-chip.tsx";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { windowOf } from "../../../data/time-axis.ts";
import { BuildTimeline } from "./build-timeline.tsx";
import { causeWords, ruleWords, STATUS_WORD, tookWords, whyWords } from "./build-words.ts";
import { buildLanesOf, type BuildIndex } from "./builds.ts";
import type { Explorer } from "./use-explorer.ts";

type Fact = readonly [name: string, value: string];

function Facts({ facts }: { readonly facts: readonly Fact[] }): ReactNode {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-caption">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-fg-3">{name}</dt>
          <dd className="text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const at = (instant: string | undefined, { timezone, now }: Clock): string =>
  instant === undefined ? "Unknown" : formatAsOf(instant, timezone, now);

function countWords({ builds, failures, skips, unchanged }: ModelBuilds): string {
  return [
    counted(builds, "build"),
    ...(failures === 0 ? [] : [`${String(failures)} failed`]),
    ...(skips === 0 ? [] : [`${String(skips)} skipped after a failure`]),
    ...(unchanged === 0 ? [] : [`${String(unchanged)} left as it was`]),
  ].join(" · ");
}

function usualWords({ usualSeconds, samples, missingDurations }: ModelBuilds): string {
  const missing =
    missingDurations === 0 ? "" : ` ${counted(missingDurations, "build")} left no time.`;
  return usualSeconds === undefined
    ? `Unknown.${missing}`
    : `${tookWords(usualSeconds)}, the middle of ${counted(samples, "timed build")}.${missing}`;
}

const timeFacts = (model: ModelBuilds): Fact[] => [
  ["Usual time", usualWords(model)],
  [
    "Time in all",
    model.modelSeconds === undefined
      ? "Unknown"
      : `${tookWords(model.modelSeconds)}, failed builds included`,
  ],
];

function successFact({ lastSuccess }: ModelBuilds, behind: boolean, clock: Clock): Fact {
  const old = behind
    ? ". Something it reads is out of date, so its rows can be old even when just built."
    : "";
  return ["Last successful build", `${at(lastSuccess?.at, clock)}${old}`];
}

function factsOf(node: LineageNode, explorer: Explorer, index: BuildIndex, clock: Clock): Fact[] {
  const rule: Fact = [node.layer === "raw" ? "Schedule" : "Refreshes", ruleWords(node)];
  if (!node.id.startsWith("model:")) {
    return [rule];
  }
  const model = index.models.get(node.id);
  const period = `Last ${explorer.builds?.range.word ?? "24 hours"}`;
  if (model === undefined) {
    return [rule, [period, index.answer.available ? "No build recorded" : "Unknown"]];
  }
  const said =
    explorer.show === "time"
      ? timeFacts(model)
      : [rule, successFact(model, explorer.staleness.nodeIds.has(node.id), clock)];
  return [...said, [period, countWords(model)]];
}

const TONE: Readonly<Record<ModelAttempt["status"], string>> = {
  built: "bg-good-bg text-good",
  failed: "bg-bad-bg text-bad",
  skipped: "bg-warning-bg text-warning",
};

const known = (seconds: number | undefined): string =>
  seconds === undefined ? "Unknown" : tookWords(seconds);

function loadsWords({ newLoads, loadsKnown, status }: ModelAttempt, clock: Clock): string {
  if (status === "skipped") {
    return "None, since it wasn’t built.";
  }
  const named = newLoads.map(({ load, endedAt }) => `${load} (${at(endedAt, clock)})`).join(", ");
  if (loadsKnown) {
    return named === "" ? "None" : named;
  }
  return named === "" ? "Unknown" : `${named}, and maybe others the build couldn’t tell`;
}

function AttemptDetails({
  attempt,
  title,
  index,
  clock,
}: {
  readonly attempt: ModelAttempt;
  readonly title: string;
  readonly index: BuildIndex;
  readonly clock: Clock;
}): ReactNode {
  const run = index.runs.get(attempt.run);
  return (
    <section
      aria-label={`${title}, one build`}
      className="flex flex-col gap-2 rounded-control bg-sunken px-3 py-2.5"
    >
      <p className="flex flex-wrap items-center gap-2 text-label font-medium">
        <span className="font-mono">{title}</span>
        <StatusChip tone={TONE[attempt.status]}>{STATUS_WORD[attempt.status]}</StatusChip>
      </p>
      <Facts
        facts={[
          ["Started", at(attempt.startedAt, clock)],
          ["Took", attempt.status === "skipped" ? "Nothing" : known(attempt.seconds)],
          ["Why", whyWords(attempt.why)],
          ["New loads in it", loadsWords(attempt, clock)],
          ...(run === undefined
            ? []
            : ([
                ["Project run", run.id],
                ["What started the run", causeWords(run)],
                ...(run.attempt === undefined ? [] : [["Repeats", run.attempt.of] as const]),
                ["Waited in the queue", known(run.queueSeconds)],
                ["Run on the clock", known(run.elapsedSeconds)],
                ["Its models’ time in all", known(run.modelSeconds)],
              ] as const)),
        ]}
      />
    </section>
  );
}

/** When it ended. One with no time of its own, as a skipped one, is known by when its run ended. */
function endWords({ endedAt, run }: ModelAttempt, { runs }: BuildIndex, clock: Clock): string {
  const ended = runs.get(run)?.endedAt;
  if (endedAt === undefined) {
    return ended === undefined ? "time unknown" : `in the run to ${at(ended, clock)}`;
  }
  return at(endedAt, clock);
}

/** How many of its builds are listed. The rest are on the timeline. */
const LISTED = 8;

function AttemptList({
  attempts,
  index,
  picked,
  pick,
  clock,
}: {
  readonly attempts: readonly ModelAttempt[];
  readonly index: BuildIndex;
  readonly picked: ModelAttempt | undefined;
  readonly pick: (attempt: ModelAttempt) => void;
  readonly clock: Clock;
}): ReactNode {
  return attempts.length === 0 ? null : (
    <ul aria-label="Newest builds" className="flex flex-wrap gap-1.5">
      {attempts.slice(0, LISTED).map((attempt) => (
        <li key={attempt.run}>
          <button
            type="button"
            aria-pressed={picked === attempt}
            onClick={() => {
              pick(attempt);
            }}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-chip px-2 text-badge tabular-nums hover:bg-hover",
              picked === attempt ? "bg-selected text-foreground" : "bg-sunken text-fg-2",
            )}
          >
            <span className="font-semibold">{STATUS_WORD[attempt.status]}</span>
            {endWords(attempt, index, clock)}
          </button>
        </li>
      ))}
    </ul>
  );
}

function BuildRecord({
  node,
  explorer,
  index,
  clock,
}: {
  readonly node: LineageNode;
  readonly explorer: Explorer;
  readonly index: BuildIndex;
  readonly clock: Clock;
}): ReactNode {
  const { graph, builds } = explorer;
  const [picked, setPicked] = useState<ModelAttempt>();
  const lanes = useMemo(() => buildLanesOf(graph, node.id, index), [graph, node.id, index]);
  const pick = (attempt: ModelAttempt) => {
    setPicked(attempt === picked ? undefined : attempt);
  };
  const title = graph.nodes.find(({ id }) => id === picked?.node)?.title ?? node.title;
  return (
    <div className="grid gap-x-8 gap-y-3 lg:grid-cols-[minmax(280px,360px)_1fr]">
      <div className="flex min-w-0 flex-col gap-3">
        <Facts facts={factsOf(node, explorer, index, clock)} />
        <AttemptList
          attempts={index.attempts.get(node.id) ?? []}
          index={index}
          picked={picked}
          pick={pick}
          clock={clock}
        />
        {picked === undefined ? null : (
          <AttemptDetails attempt={picked} title={title} index={index} clock={clock} />
        )}
      </div>
      {builds === undefined || !index.answer.available ? null : (
        <BuildTimeline
          lanes={lanes}
          window={windowOf(builds.range, Date.parse(index.answer.until))}
          range={builds.range}
          clock={clock}
          picked={picked}
          pick={pick}
        />
      )}
    </div>
  );
}

export function BuildDetails({
  node,
  explorer,
}: {
  readonly node: LineageNode;
  readonly explorer: Explorer;
}): ReactNode {
  const { index, clock } = explorer;
  return (
    <div className="flex max-h-[42vh] basis-full flex-col gap-3 overflow-y-auto overscroll-contain border-t border-line-faint pt-3">
      {index === undefined || clock === undefined ? (
        <p className="text-caption text-fg-2">
          {explorer.builds?.load.state === "failed"
            ? "Its builds couldn’t be read."
            : "Reading builds…"}
        </p>
      ) : (
        <BuildRecord key={node.id} node={node} explorer={explorer} index={index} clock={clock} />
      )}
    </div>
  );
}
