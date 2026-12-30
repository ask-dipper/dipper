// PROTOTYPE. Three ways to lay out the same Shopify setup.
import { CheckIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { SourceIcon } from "../../components/source-icon.tsx";
import {
  Connected,
  Credentials,
  StepBody,
  TestButton,
  TestResult,
  TITLES,
} from "./parts.tsx";
import { useSetup, type Outcome, type Setup, type StepId } from "./setup.ts";

export interface LayoutProps {
  /** What the pretend connection test finds. */
  readonly outcome: Outcome;
  readonly start?: StepId | undefined;
}

function Header({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <header className="flex items-center gap-3">
      <SourceIcon kind="library" name="shopify" />
      <div className="min-w-0">{children}</div>
    </header>
  );
}

/** The step's number, or a check once it's done. */
function StepMark({
  number,
  done,
  current,
}: {
  readonly number: number;
  readonly done: boolean;
  readonly current: boolean;
}): ReactNode {
  return (
    <span
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full text-badge tabular-nums",
        done
          ? "bg-good-bg text-good"
          : current
            ? "bg-info-bg text-info"
            : "bg-sunken text-fg-2",
      )}
    >
      {done ? <CheckIcon aria-hidden className="size-3.5" /> : number}
      {done ? <span className="sr-only">Done</span> : null}
    </span>
  );
}

/** The step on show, and the ways to move between steps. */
function useSteps(setup: Setup, start: StepId | undefined) {
  const [wanted, setStep] = useState<StepId>(start ?? "data");
  // A changed choice can take the current step away.
  const step = setup.steps.includes(wanted) ? wanted : "connect";
  const index = setup.steps.indexOf(step);
  return {
    step,
    index,
    setStep,
    back: setup.steps[index - 1],
    next: (): void => {
      setup.finish(step);
      setStep(setup.steps[index + 1] ?? step);
    },
  };
}

/** Moves the focus to the step's heading when the step changes, but not when the page opens. */
function useStepFocus(step: StepId) {
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef(step);
  useEffect(() => {
    if (last.current !== step) {
      last.current = step;
      heading.current?.focus();
    }
  }, [step]);
  return heading;
}

function StepButtons({
  setup,
  steps,
}: {
  readonly setup: Setup;
  readonly steps: ReturnType<typeof useSteps>;
}): ReactNode {
  const { step, back } = steps;
  return (
    <div className="flex items-center gap-2">
      {step === "connect" ? (
        <TestButton setup={setup} />
      ) : (
        <Button type="button" size="sm" disabled={setup.kinds.length === 0} onClick={steps.next}>
          {step === "data" ? "Continue" : "I’ve done this"}
        </Button>
      )}
      {back === undefined ? null : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            steps.setStep(back);
          }}
        >
          Back
        </Button>
      )}
    </div>
  );
}

/** Option A: one step fills the page, with the whole path beside it. */
export function OneAtATime({ outcome, start }: LayoutProps): ReactNode {
  const setup = useSetup(outcome, start);
  const steps = useSteps(setup, start);
  const heading = useStepFocus(steps.step);
  return (
    <main className="min-h-screen bg-background px-6 py-10 text-foreground">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <Header>
          <h1 className="text-headline font-semibold">Connect Shopify</h1>
        </Header>
        <div className="grid items-start gap-6 md:grid-cols-[13rem_minmax(0,1fr)]">
          <nav aria-label="Setup steps">
            <ol className="flex flex-col gap-1">
              {setup.steps.map((id, index) => {
                const current = id === steps.step;
                const done = id === "connect" ? setup.connected : setup.done.has(id);
                return (
                  <li key={id}>
                    <button
                      type="button"
                      aria-current={current ? "step" : undefined}
                      disabled={!current && !done && index > steps.index}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-label enabled:hover:bg-hover disabled:text-fg-3",
                        current ? "font-semibold" : "text-fg-2",
                      )}
                      onClick={() => {
                        steps.setStep(id);
                      }}
                    >
                      <StepMark number={index + 1} done={done} current={current} />
                      {TITLES[id]}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
          <section className="flex min-w-0 flex-col gap-5 rounded-card bg-card p-6 shadow-card">
            <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
              {setup.connected && steps.step === "connect"
                ? "Shopify is connected"
                : TITLES[steps.step]}
            </h2>
            {steps.step === "connect" && setup.connected ? (
              <>
                <TestResult setup={setup} goTo={steps.setStep} />
                <Connected setup={setup} />
              </>
            ) : (
              <>
                <StepBody step={steps.step} setup={setup} columns />
                {steps.step === "connect" ? (
                  <TestResult setup={setup} goTo={steps.setStep} />
                ) : null}
                <StepButtons setup={setup} steps={steps} />
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

/** Option B: every step on one page to tick off, with the connection form always in reach. */
export function Checklist({ outcome }: LayoutProps): ReactNode {
  const setup = useSetup(outcome);
  const places = useRef<Partial<Record<StepId, HTMLElement | null>>>({});
  const goTo = (step: StepId): void => {
    setup.finish(step, false);
    places.current[step]?.scrollIntoView({ block: "center" });
    places.current[step]?.focus();
  };
  return (
    <main className="min-h-screen bg-background px-6 py-10 text-foreground">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <Header>
          <h1 className="text-headline font-semibold">Connect Shopify</h1>
          <p className="text-body text-fg-2">Do the steps in Shopify, then test it here.</p>
        </Header>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <ol className="divide-y rounded-card bg-card px-6 shadow-card">
            {setup.steps
              .filter((id) => id !== "connect")
              .map((id, index) => {
                const done = setup.done.has(id);
                return (
                  <li key={id} className="py-5">
                    <section
                      ref={(element) => {
                        places.current[id] = element;
                      }}
                      tabIndex={-1}
                      aria-label={TITLES[id]}
                      className="flex flex-col gap-4 outline-none"
                    >
                      <div className="flex items-center gap-2.5">
                        <StepMark number={index + 1} done={done} current={false} />
                        <h2 className="min-w-0 flex-1 text-lead font-semibold">{TITLES[id]}</h2>
                        {id === "data" ? null : (
                          <label className="flex cursor-pointer items-center gap-2 text-label text-fg-2">
                            <Checkbox
                              checked={done}
                              aria-label={`Done: ${TITLES[id]}`}
                              onCheckedChange={(value) => {
                                setup.finish(id, value === true);
                              }}
                            />
                            Done
                          </label>
                        )}
                      </div>
                      {done && id !== "data" ? null : (
                        <div className="pl-8.5">
                          <StepBody step={id} setup={setup} columns />
                        </div>
                      )}
                    </section>
                  </li>
                );
              })}
          </ol>
          <aside
            aria-label={TITLES.connect}
            className="flex flex-col gap-5 rounded-card bg-card p-6 shadow-card lg:sticky lg:top-6"
          >
            <h2 className="text-lead font-semibold">
              {setup.connected ? "Shopify is connected" : TITLES.connect}
            </h2>
            {setup.connected ? null : <Credentials setup={setup} />}
            <TestResult setup={setup} goTo={goTo} />
            {setup.connected ? (
              <Connected setup={setup} />
            ) : (
              <div>
                <TestButton setup={setup} />
              </div>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}

/** Option C: a card in the conversation, where each step opens as the last one closes. */
export function InChat({ outcome, start }: LayoutProps): ReactNode {
  const setup = useSetup(outcome, start);
  const steps = useSteps(setup, start);
  const heading = useStepFocus(steps.step);
  return (
    <main className="min-h-screen bg-card px-4 py-8 text-foreground">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <p className="max-w-[85%] self-end rounded-card bg-bubble px-3.5 py-2 text-body">
          Connect our Shopify store
        </p>
        <p className="text-body text-pretty">
          Shopify needs you to make a small app that lets me read your store. I’ll walk you through
          it here.
        </p>
        <section
          aria-label="Connect Shopify"
          className="flex min-w-0 flex-col gap-4 rounded-card border p-4"
        >
          <Header>
            <h3 className="text-lead font-semibold">
              {setup.connected ? "Shopify is connected" : "Connect Shopify"}
            </h3>
          </Header>
          <ol className="flex flex-col gap-3">
            {setup.steps.map((id, index) => {
              const current = id === steps.step;
              const done = id === "connect" ? setup.connected : setup.done.has(id);
              return (
                <li key={id} className="flex flex-col gap-3">
                  <div className="flex items-center gap-2.5">
                    <StepMark number={index + 1} done={done} current={current} />
                    <h4
                      ref={current ? heading : undefined}
                      tabIndex={-1}
                      className={cn(
                        "min-w-0 flex-1 text-body outline-none",
                        current ? "font-semibold" : "text-fg-2",
                      )}
                    >
                      {TITLES[id]}
                    </h4>
                    {done && !current ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-label={`Open ${TITLES[id]}`}
                        onClick={() => {
                          steps.setStep(id);
                        }}
                      >
                        Open
                      </Button>
                    ) : null}
                  </div>
                  {current ? (
                    <div className="flex min-w-0 flex-col gap-4 pb-2 pl-8.5">
                      {setup.connected && id === "connect" ? null : (
                        <StepBody step={id} setup={setup} />
                      )}
                      {id === "connect" ? <TestResult setup={setup} goTo={steps.setStep} /> : null}
                      {id === "connect" && setup.connected ? (
                        <Connected setup={setup} />
                      ) : (
                        <StepButtons setup={setup} steps={steps} />
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </main>
  );
}
