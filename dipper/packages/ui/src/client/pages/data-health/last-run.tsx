// How a schedule's last run went, in the Loads table: an icon and a word unless it succeeded, and
// when it ended or started. A failed run says why, from run.get, when the person points at it or
// moves to it.
import type { OneLoad } from "@dipper/core/browser";
import {
  CircleCheckIcon,
  CircleSlashIcon,
  CircleXIcon,
  ClockIcon,
  LoaderCircleIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { TagCard } from "../../components/metric-card.tsx";
import { inFlight, STAGE_WORD, stageOf } from "../../data/run-status.ts";
import type { Clock } from "../../data/clock.ts";
import { When } from "../../components/as-of-time.tsx";
import { Reason, type RunActions } from "./run-details.tsx";

export type Run = NonNullable<OneLoad["lastRun"]>;

const STATUS: Readonly<
  Record<
    Run["status"],
    {
      readonly icon: typeof ClockIcon;
      readonly tone: string;
      readonly word?: string;
      readonly spins?: boolean;
    }
  >
> = {
  succeeded: { icon: CircleCheckIcon, tone: "text-good" },
  failed: { icon: CircleXIcon, tone: "text-bad", word: "Failed" },
  running: { icon: LoaderCircleIcon, tone: "text-info", word: "Running", spins: true },
  queued: { icon: ClockIcon, tone: "text-neutral", word: "Queued" },
  canceled: { icon: CircleSlashIcon, tone: "text-neutral", word: "Canceled" },
};

interface LastRunProps {
  readonly run: Run | undefined;
  readonly clock: Clock;
  readonly getRun: RunActions["getRun"];
}

/** The icon and word for what the run does now where that is known, else for how it stands. */
function lookOf(run: Run): (typeof STATUS)[Run["status"]] {
  const stage = stageOf(run)?.stage;
  return stage === undefined
    ? STATUS[run.status]
    : { ...STATUS[stage === "waiting" ? "queued" : "running"], word: STAGE_WORD[stage] };
}

/** How the run went, as an icon and a word unless it succeeded, and when it ended or started. */
function Status({ run, clock }: { readonly run: Run; readonly clock: Clock }): ReactNode {
  const { icon: Icon, tone, word, spins } = lookOf(run);
  const at = run.endedAt ?? run.startedAt;
  return (
    <>
      <Icon
        aria-label={word === undefined ? "Succeeded" : undefined}
        aria-hidden={word !== undefined}
        className={cn(
          "h-lh w-3.5 shrink-0",
          tone,
          spins === true ? "motion-safe:animate-spin" : "",
        )}
      />
      <span className="flex flex-wrap gap-x-1.5">
        {at === undefined || inFlight(run.status) ? null : (
          <span className="text-foreground">
            <When at={at} clock={clock} />
          </span>
        )}
        {word === undefined ? null : (
          <span
            className={cn(
              "text-caption leading-[inherit] font-medium",
              tone,
              run.status === "failed" ? "underline decoration-dotted underline-offset-4" : "",
            )}
          >
            {word}
          </span>
        )}
      </span>
    </>
  );
}

// In a narrow table the word moves below the date, and the icon stays on the first line.
const STATUS_LINE = "inline-flex min-h-7 items-start gap-1.5 text-left align-top leading-7";

/** The last run's status, if it ran. A failed one is a button that says why on hover or focus. */
export function LastRun({ run, clock, getRun }: LastRunProps): ReactNode {
  if (run === undefined) {
    return <span className="text-fg-3">Not run yet</span>;
  }
  if (run.status !== "failed") {
    return (
      <span className={STATUS_LINE}>
        <Status run={run} clock={clock} />
      </span>
    );
  }
  const words = (
    <button
      type="button"
      className={cn(STATUS_LINE, "-mx-1 cursor-help rounded-chip px-1 hover:bg-sunken")}
    >
      <Status run={run} clock={clock} />
    </button>
  );
  return (
    <TagCard words={words}>
      <div className="flex max-h-72 flex-col gap-2 overflow-y-auto text-label">
        <p className="font-semibold text-foreground">Why it failed</p>
        <Reason id={run.id} getRun={getRun} />
      </div>
    </TagCard>
  );
}
