// Under the picked item in Lineage's Refresh and Execution time views: what is set to refresh it,
// what its builds did, its timeline, and one build's own record.
import type { LineageNode, ModelAttempt, ModelBuilds, ProjectRun } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { StatusChip } from "../../../components/status-chip.tsx";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { BuildTimeline } from "./build-timeline.tsx";
import {
  causeWords,
  resultWords,
  ruleWords,
  STATUS_WORD,
  tookWords,
  whyWords,
} from "./build-words.ts";
import { attemptAt, isBuild, type BuildIndex, type BuildKey } from "./builds.ts";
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

function countWords({ builds, failures, skips, unchanged, waits }: ModelBuilds): string {
  return [
    counted(builds, "build"),
    ...(failures === 0 ? [] : [`${String(failures)} failed`]),
    ...(skips === 0 ? [] : [`${String(skips)} skipped after a failure`]),
    ...(waits === 0 ? [] : [`${String(waits)} left waiting for its rule`]),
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

/** What the newest run did about its refresh rule, where that isn't to build it. */
function ruleFacts({ rule }: ModelBuilds): Fact[] {
  if (rule === undefined || rule.state === "builds" || rule.state === "follows_loads") {
    return [];
  }
  if (rule.problem !== undefined) {
    return [["Its rule", rule.problem]];
  }
  const waits = rule.waitingFor.length === 0 ? "its next time" : rule.waitingFor.join(", ");
  return [["Waiting for", `${waits}. Its inputs may have newer data.`]];
}

/** The states in which the running stack goes by the model's own rule. */
const BY_ITS_RULE: ReadonlySet<string> = new Set(["builds", "waiting", "stopped"]);

const VIEW_IN_FULL =
  "A view. It holds no rows of its own, so its builds say nothing of how old its data is.";

function startFact(node: LineageNode, model: ModelBuilds | undefined): Fact {
  if (node.layer === "raw") {
    return ["Schedule", ruleWords(node)];
  }
  const own = model?.rule !== undefined && BY_ITS_RULE.has(model.rule.state);
  return ["Refreshes", own ? "By a rule of its own" : ruleWords(node)];
}

function factsOf(
  node: LineageNode,
  explorer: Pick<Explorer, "builds" | "show" | "staleness">,
  index: BuildIndex,
  clock: Clock,
): Fact[] {
  const model = index.models.get(node.id);
  const rule = startFact(node, model);
  if (!node.id.startsWith("model:")) {
    return [rule];
  }
  const { truncated, available } = index.answer;
  const period = truncated ? "Newest runs" : `Last ${explorer.builds?.range.word ?? "24 hours"}`;
  if (model === undefined) {
    return [rule, [period, available ? "No build recorded" : "Unknown"]];
  }
  const counts: Fact = [period, countWords(model)];
  if (!model.stored) {
    return [rule, ["Kind", VIEW_IN_FULL], counts];
  }
  if (explorer.show === "time") {
    return [...timeFacts(model), counts];
  }
  const isBehind = explorer.staleness.nodeIds.has(node.id);
  return [rule, ...ruleFacts(model), successFact(model, isBehind, clock), counts];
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

const runFacts = (run: ProjectRun): Fact[] => [
  ["Project run", run.id],
  ["Its result", resultWords(run)],
  ["What started the run", causeWords(run)],
  ...(run.attempt === undefined ? [] : [["Repeats", run.attempt.of] as const]),
  ["Waited in the queue", known(run.queueSeconds)],
  ["Run on the clock", known(run.elapsedSeconds)],
  ["Its models’ time in all", known(run.modelSeconds)],
];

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
          ...(attempt.status === "skipped"
            ? []
            : ([
                ["Started", at(attempt.startedAt, clock)],
                ["Took", known(attempt.seconds)],
              ] as const)),
          ["Why", whyWords(attempt)],
          ["New loads in it", loadsWords(attempt, clock)],
          ...(run === undefined ? [] : runFacts(run)),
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

/** How many of its builds are listed at first, and how many more each time. */
const LISTED = 8;

interface Picking {
  readonly picked: BuildKey | undefined;
  readonly pick: (key: BuildKey) => void;
}

function AttemptList({
  attempts,
  index,
  picked,
  pick,
  clock,
}: Picking & {
  readonly attempts: readonly ModelAttempt[];
  readonly index: BuildIndex;
  readonly clock: Clock;
}): ReactNode {
  const [shown, setShown] = useState(LISTED);
  const chip = "inline-flex h-7 items-center gap-1.5 rounded-chip px-2 text-badge tabular-nums";
  return attempts.length === 0 ? null : (
    <ul aria-label="Newest builds" className="flex flex-wrap gap-1.5">
      {attempts.slice(0, shown).map((attempt) => (
        <li key={attempt.run}>
          <button
            type="button"
            aria-pressed={isBuild(picked, attempt)}
            onClick={() => {
              pick(attempt);
            }}
            className={cn(
              chip,
              "hover:bg-hover",
              isBuild(picked, attempt) ? "bg-selected text-foreground" : "bg-sunken text-fg-2",
            )}
          >
            <span className="font-semibold">{STATUS_WORD[attempt.status]}</span>
            {endWords(attempt, index, clock)}
          </button>
        </li>
      ))}
      {attempts.length <= shown ? null : (
        <li>
          <button
            type="button"
            onClick={() => {
              setShown(shown + LISTED);
            }}
            className={cn(chip, "font-medium text-fg-2 underline hover:text-foreground")}
          >
            Show older builds
          </button>
        </li>
      )}
    </ul>
  );
}

/** The build picked, by what it is of, so reading the builds again keeps it, or lets it go. */
function usePicked(index: BuildIndex): Picking & { readonly attempt: ModelAttempt | undefined } {
  const [key, setKey] = useState<BuildKey>();
  const attempt = attemptAt(index, key);
  return {
    attempt,
    picked: attempt,
    pick: ({ node, run }) => {
      setKey(isBuild(attempt, { node, run }) ? undefined : { node, run });
    },
  };
}

function BuildRecord({
  node,
  explorer: { graph, builds, show, staleness },
  index,
  clock,
}: {
  readonly node: LineageNode;
  readonly explorer: Explorer;
  readonly index: BuildIndex;
  readonly clock: Clock;
}): ReactNode {
  const { attempt, picked, pick } = usePicked(index);
  const title = graph.nodes.find(({ id }) => id === picked?.node)?.title ?? node.title;
  return (
    <div
      onKeyDown={(event) => {
        // Escape closes the build's record first, and the item's details the next time.
        if (event.key === "Escape" && attempt !== undefined) {
          event.stopPropagation();
          pick(attempt);
        }
      }}
      className="grid gap-x-8 gap-y-3 xl:grid-cols-[minmax(280px,360px)_1fr]"
    >
      <div className="flex min-w-0 flex-col gap-3 px-1">
        <Facts facts={factsOf(node, { builds, show, staleness }, index, clock)} />
        <AttemptList
          attempts={index.attempts.get(node.id) ?? []}
          index={index}
          picked={picked}
          pick={pick}
          clock={clock}
        />
        {attempt === undefined ? null : (
          <AttemptDetails attempt={attempt} title={title} index={index} clock={clock} />
        )}
      </div>
      {builds === undefined || index.answer.runs.length === 0 ? null : (
        <BuildTimeline
          graph={graph}
          node={node.id}
          index={index}
          range={builds.range}
          clock={clock}
          picked={attempt}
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
  const { index, clock, builds } = explorer;
  return (
    <div className="basis-full border-t border-line-faint pt-3">
      {index === undefined || clock === undefined ? (
        <p className="text-caption text-fg-2">
          {builds?.load.state === "failed" ? "Its builds couldn’t be read." : "Reading builds…"}
        </p>
      ) : (
        <BuildRecord
          key={node.id}
          node={node}
          explorer={explorer}
          index={index}
          // The builds' own time zone, so these times and the line above the map agree.
          clock={{ ...clock, timezone: index.answer.timezone }}
        />
      )}
    </div>
  );
}
