// The agent's plan in the chat (concept/chat.md#plans): the steps of a longer job as a checklist,
// each pending, running, done, failed, or waiting on the person. A step that names a run shows the
// run's own state, read here while the run goes, so it stays true after the agent's turn ends.
// Once every step is done the plan folds to one line.
import { pathOf, type OneRun } from "@dipper/core/browser";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  HandIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Link } from "../navigation/router.tsx";
import { isFinished } from "./rows.ts";
import { useRuns, type GetRun, type Runs } from "./use-runs.ts";
import { statusFrom, type Plan, type PlanStatus, type PlanStep } from "@dipper/agent/browser";

/** The plan with each run's state in place of what the plan said of its step. */
function withRuns(plan: Plan, runs: Runs): Plan {
  const steps = plan.steps.map((step): PlanStep => {
    const run = step.run === undefined ? undefined : runs[step.run];
    if (run === undefined) {
      return step;
    }
    const { queued: _was, ...rest } = step;
    return {
      ...rest,
      status: statusFrom(run.status, step.status),
      ...(run.status === "queued" ? { queued: true } : {}),
    };
  });
  return { ...plan, steps };
}

interface Look {
  readonly icon: LucideIcon;
  /** Read out before the step's words, since the icon alone says nothing to a screen reader. */
  readonly says: string;
  readonly iconClass: string;
  readonly textClass: string;
}

const LOOKS: Record<PlanStatus, Look> = {
  pending: {
    icon: CircleDashedIcon,
    says: "Not started",
    iconClass: "text-fg-3",
    textClass: "text-fg-2",
  },
  running: {
    icon: LoaderCircleIcon,
    says: "In progress",
    iconClass: "animate-spin text-foreground motion-reduce:animate-none",
    textClass: "font-medium text-foreground",
  },
  done: { icon: CheckIcon, says: "Done", iconClass: "text-fg-3", textClass: "text-fg-3" },
  failed: {
    icon: CircleAlertIcon,
    says: "Didn't work",
    iconClass: "text-bad",
    textClass: "text-foreground",
  },
  waiting: {
    icon: HandIcon,
    says: "Waiting on you",
    iconClass: "text-warning",
    textClass: "font-medium text-foreground",
  },
};

/** "about 4 min", from a rough number of seconds. */
export function about(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `about ${String(minutes)} min`;
}

/** The few words under a step that say more than its icon: why it waits, or that it failed. */
function noteOf(step: PlanStep, run: OneRun | undefined): string | undefined {
  if (step.status === "waiting") {
    return "Waiting on you";
  }
  if (step.status === "failed") {
    return run?.status === "canceled" ? "Canceled" : "Didn't work";
  }
  if (step.status !== "running" || step.queued !== true) {
    return undefined;
  }
  const starts = run?.waiting?.startsInSeconds;
  return starts === undefined ? "Waiting its turn" : `Waiting its turn, starts in ${about(starts)}`;
}

const NOTE_CLASS: Partial<Record<PlanStatus, string>> = {
  waiting: "text-warning",
  failed: "text-bad",
};

function StepLine({ step, run }: { readonly step: PlanStep; readonly run?: OneRun }): ReactNode {
  const look = LOOKS[step.status];
  const Icon = look.icon;
  const note = noteOf(step, run);
  return (
    <li className="flex min-w-0 items-start gap-2.5" data-status={step.status}>
      <Icon aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", look.iconClass)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className={cn("text-pretty wrap-anywhere", look.textClass)}>
          <span className="sr-only">{look.says}: </span>
          {step.text}
        </span>
        {note === undefined ? null : (
          <span
            className={cn("text-[12.5px] wrap-anywhere", NOTE_CLASS[step.status] ?? "text-fg-3")}
          >
            <span aria-hidden>{note}</span>
            {step.run !== undefined && step.status === "running" ? (
              <>
                {" · "}
                <Link href={pathOf({ page: "data-health" })} className="underline">
                  See what&apos;s ahead
                </Link>
              </>
            ) : null}
          </span>
        )}
      </div>
    </li>
  );
}

function Steps({ plan, runs }: { readonly plan: Plan; readonly runs: Runs }): ReactNode {
  return (
    <ol className="flex flex-col gap-1.5 text-[13.5px]">
      {plan.steps.map((step, index) => {
        const run = step.run === undefined ? undefined : runs[step.run];
        return (
          // A plan's steps keep their order, and two may share their words.
          <StepLine
            key={`${String(index)} ${step.text}`}
            step={step}
            {...(run === undefined ? {} : { run })}
          />
        );
      })}
    </ol>
  );
}

/** A finished plan: one line, which opens to the steps. */
function Finished({ plan, runs }: { readonly plan: Plan; readonly runs: Runs }): ReactNode {
  const [open, setOpen] = useState(false);
  const count = plan.steps.length;
  return (
    <section
      aria-label={`Plan: ${plan.title}`}
      className="flex min-w-0 max-w-full flex-col gap-2 self-start"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex max-w-full items-center gap-1.5 self-start text-left text-[12.5px] text-fg-3 hover:text-foreground"
      >
        <CircleCheckIcon aria-hidden className="size-3.5 shrink-0 text-good" />
        <span className="min-w-0 wrap-anywhere">
          {plan.title} · all {count} steps done
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div className="ml-5 min-w-0">
          <Steps plan={plan} runs={runs} />
        </div>
      ) : null}
    </section>
  );
}

interface PlanCardProps {
  readonly plan: Plan;
  readonly getRun: GetRun;
}

export function PlanCard({ plan: written, getRun }: PlanCardProps): ReactNode {
  // Only a step the plan left running may have moved since: an ended run stays as it ended.
  const watched = written.steps.flatMap(({ run, status }) =>
    run !== undefined && status === "running" ? [run] : [],
  );
  const runs = useRuns(watched, getRun);
  const plan = withRuns(written, runs);
  if (isFinished(plan)) {
    return <Finished plan={plan} runs={runs} />;
  }
  const done = plan.steps.filter((step) => step.status === "done").length;
  return (
    <section
      aria-label={`Plan: ${plan.title}`}
      className="flex min-w-0 max-w-3xl flex-col gap-2.5 rounded-card border px-4 py-3.5"
    >
      <header className="flex min-w-0 items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-[13.5px] font-semibold text-pretty wrap-anywhere text-foreground">
          {plan.title}
        </h3>
        <p className="shrink-0 text-[12.5px] text-fg-3 tabular-nums">
          {done} of {plan.steps.length} done
        </p>
      </header>
      <Steps plan={plan} runs={runs} />
    </section>
  );
}
