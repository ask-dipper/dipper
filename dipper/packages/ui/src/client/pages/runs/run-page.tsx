// One run of a workflow (concept/workflows.md#a-run): each step and how it stands, what went wrong,
// and Try again. It reads again on its own until the run ends.
import { pathOf, workflowWords, type WorkRun } from "@dipper/core/browser";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CircleSlashIcon,
  CircleXIcon,
  HandIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { When } from "../../components/as-of-time.tsx";
import { CARD } from "../../components/card-style.ts";
import { useAction } from "../../data/action.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { Link } from "../../navigation/router.tsx";
import { Dipping } from "../../states/dipping.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";

type Step = NonNullable<WorkRun["steps"]>[number];

interface Look {
  readonly icon: LucideIcon;
  readonly tone: string;
  readonly word: string;
}

const RUNNING: Look = { icon: LoaderCircleIcon, tone: "text-info", word: "Running" };
const STATES: Readonly<Record<Step["state"], Look>> = {
  not_started: { icon: CircleDashedIcon, tone: "text-fg-3", word: "Not started" },
  left_out: { icon: CircleSlashIcon, tone: "text-fg-3", word: "Left out" },
  ready: RUNNING,
  running: RUNNING,
  waiting: RUNNING,
  done: { icon: CircleCheckIcon, tone: "text-good", word: "Done" },
  failed: { icon: CircleXIcon, tone: "text-bad", word: "Failed" },
  unknown: { icon: CircleHelpIcon, tone: "text-bad", word: "May or may not have happened" },
  stopped: { icon: CircleSlashIcon, tone: "text-fg-3", word: "Cancelled" },
};
const ASKS: Look = { icon: HandIcon, tone: "text-foreground", word: "Waits for your answer" };

/** States a run stays in until someone does something. */
const ENDED: ReadonlySet<Step["state"]> = new Set(["done", "failed", "stopped", "unknown"]);
const AGAIN: ReadonlySet<Step["state"]> = new Set(["failed", "stopped"]);

/** A run moves quickly, and a person watches it here. */
const EVERY_MS = 3000;

const inWords = (id: string): string =>
  `${id.charAt(0).toUpperCase()}${id.slice(1).replaceAll("_", " ")}`;

const lookOf = ({ state, asks }: Pick<Step, "state" | "asks">): Look =>
  asks === undefined ? STATES[state] : ASKS;

function State({ of }: { readonly of: Pick<Step, "state" | "asks"> }): ReactNode {
  const { icon: Icon, tone, word } = lookOf(of);
  const spins = Icon === LoaderCircleIcon && "motion-safe:animate-spin";
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium", tone)}>
      <Icon aria-hidden className={cn("size-4", spins)} />
      {word}
    </span>
  );
}

function StepLine({ step, run }: { readonly step: Step; readonly run: string }): ReactNode {
  return (
    <li className="flex flex-col gap-1.5 py-3">
      <span className="flex items-baseline justify-between gap-4">
        <span className="min-w-0 text-[14px] font-medium wrap-anywhere">
          {inWords(step.id)}
          <span className="ml-2 font-mono text-[12px] font-normal text-fg-3 max-sm:hidden">
            {step.task.replace(/^(?:command|function|workflow):/u, "")}
          </span>
        </span>
        <State of={step} />
      </span>
      {step.error === undefined ? null : (
        <span className="text-[13px] wrap-anywhere text-fg-2">{step.error}</span>
      )}
      {step.asks === undefined ? null : (
        <Link
          className="text-[13px] text-brand-strong hover:underline"
          href={`${pathOf({ page: "inbox" })}/workflow-${run}`}
        >
          Read and answer it in Inbox
        </Link>
      )}
    </li>
  );
}

/** What it gave, once it is done. */
function Gave({ title, result }: { readonly title: string; readonly result: unknown }): ReactNode {
  return (
    <section aria-label="Result" className={`${CARD} flex flex-col gap-2 px-6 py-5`}>
      <h2 className="text-[18px] font-semibold">Result</h2>
      <p className="text-[13.5px] whitespace-pre-wrap wrap-anywhere">
        {workflowWords(title, result)}
      </p>
    </section>
  );
}

interface ShownProps {
  readonly run: WorkRun;
  readonly clock: Clock;
  readonly again: ReactNode;
}

function Shown({ run, clock, again }: ShownProps): ReactNode {
  const { title = "Run", steps = [], error } = run;
  const asks = steps.some((step) => step.asks !== undefined);
  return (
    <>
      <section aria-label="Steps" className={`${CARD} flex flex-col gap-3 px-6 py-5`}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <span className="flex min-w-0 flex-col gap-1">
            <h1 className="text-[20px] font-bold tracking-tight wrap-anywhere">{title}</h1>
            <span className="text-[13px] text-fg-3">
              Started <When at={run.createdAt} clock={clock} />
            </span>
          </span>
          <span className="flex items-center gap-3">
            <State of={asks ? { state: run.state, asks: "" } : run} />
            {again}
          </span>
        </header>
        {steps.length > 0 || error === undefined ? null : (
          <p className="text-[13px] wrap-anywhere text-fg-2">{error}</p>
        )}
        <ol className="flex flex-col divide-y">
          {steps.map((step) => (
            <StepLine key={step.id} step={step} run={run.id} />
          ))}
        </ol>
      </section>
      {run.state === "done" && run.result !== undefined ? (
        <Gave title={title} result={run.result} />
      ) : null}
    </>
  );
}

interface RunPageProps {
  readonly api: Pick<Api, "calendar" | "workGet" | "workRetry">;
  readonly id: string;
}

export function RunPage({ api, id }: RunPageProps): ReactNode {
  const load = useCallback(async () => api.workGet(id), [api, id]);
  const run = useLoad(load, {
    poll: { ticks: useRefreshes(EVERY_MS), busy: ({ state }) => !ENDED.has(state) },
  });
  const clock = useClock(api);
  const action = useAction({ again: true });
  usePageTitle(run.state === "loaded" ? (run.value.title ?? "Run") : "Run");
  if (run.state === "loading" || clock === undefined) {
    return <Dipping label="Opening run…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[800px] flex-col gap-5 px-6 pt-8 pb-16">
      <Loaded load={run}>
        {(found) => (
          <Shown
            run={found}
            clock={clock}
            again={
              AGAIN.has(found.state) ? (
                <Button
                  size="sm"
                  disabled={action.busy}
                  onClick={() => {
                    action.run(async () => {
                      const next = await api.workRetry(id);
                      run.change(() => next);
                    });
                  }}
                >
                  Try again
                </Button>
              ) : null
            }
          />
        )}
      </Loaded>
      <Problem text={action.problem} />
    </main>
  );
}
