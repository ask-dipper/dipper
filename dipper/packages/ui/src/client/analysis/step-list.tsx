// A notebook's steps down the page (concept/notebooks.md): text as text, each dataset as a card
// (step-card.tsx), and between them a line that adds another.
import type { Component } from "@dipper/core/browser";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { DrawnProvider } from "../components/draw-in.tsx";
import { CardMenu } from "../components/edit/menu.tsx";
import { ComponentView } from "../components/kinds/component.tsx";
import { MarkdownText } from "../components/markdown.tsx";
import { SharedScalesProvider } from "../components/shared-scales.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { useInsertFocus } from "../layout/edit/insert.tsx";
import { HandEdits } from "../layout/layout.tsx";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { Problem } from "../states/problem.tsx";
import { AddStep } from "./add-step.tsx";
import { StepCard } from "./step-card.tsx";
import { stepsOf, type Step } from "./steps.ts";
import { useRuns, type AnalysisEdit, type Runs } from "./use-runs.ts";
import { useWording } from "../wording/level.tsx";
import { ANALYSIS } from "../wording/analysis.ts";

type Datasets = Page["datasets"];

/** The rows as they were, for the datasets being read again. */
const withLast = (now: Datasets, last: Datasets): Datasets =>
  new Map(
    [...now].map(([name, load]) => [
      name,
      load.state === "loading" ? (last.get(name) ?? load) : load,
    ]),
  );

/** After a run the page reads every step again. Each shows what it had until its answer comes. */
function useLastRows(datasets: Datasets): Datasets {
  const [seen, setSeen] = useState(datasets);
  const [shown, setShown] = useState(datasets);
  if (seen !== datasets) {
    setSeen(datasets);
    setShown(withLast(datasets, shown));
  }
  return shown;
}

function Text({ component }: { readonly component: Component }): ReactNode {
  if (component.type !== "markdown") {
    return <ComponentView component={component} />;
  }
  const { id, title, text } = component;
  return (
    <div data-tile={id} className="relative min-w-0">
      <CardMenu id={id} title={title ?? "text"}>
        <div className="flex min-w-0 flex-col gap-2">
          {title === undefined ? null : (
            <h2 className="text-title font-semibold tracking-tight">{title}</h2>
          )}
          {text.trim() === "" ? (
            <p className="text-lead leading-7 text-fg-3">Empty text</p>
          ) : (
            <MarkdownText text={text} className="text-lead leading-7" />
          )}
        </div>
      </CardMenu>
    </div>
  );
}

const keyOf = (step: Step): string => (step.kind === "text" ? step.component.id : step.name);

interface StepsProps {
  readonly steps: readonly Step[];
  readonly runs: Runs | undefined;
  readonly send: SendOp | undefined;
}

function Steps({ steps, runs, send }: StepsProps): ReactNode {
  const add = (index: number): ReactNode =>
    runs === undefined || send === undefined ? null : (
      <AddStep spot={{ steps, index }} edit={runs.edit} send={send} />
    );
  return (
    <>
      {steps.map((step, index) => (
        <Fragment key={keyOf(step)}>
          {add(index)}
          {step.kind === "text" ? (
            <Text component={step.component} />
          ) : (
            <StepCard step={step} steps={steps} />
          )}
        </Fragment>
      ))}
      {add(steps.length)}
    </>
  );
}

/** The way to send one op, for the Edit menus, which a run waits for too. */
function useSend(edit: AnalysisEdit | undefined): SendOp | undefined {
  return useMemo(
    () =>
      edit === undefined
        ? undefined
        : async (op, onSaved) => {
            if (await edit(op)) {
              onSaved?.();
            }
          },
    [edit],
  );
}

export function StepList(): ReactNode {
  const say = useWording(ANALYSIS);
  const page = usePage("app");
  const { layout } = page.app;
  const datasets = useLastRows(page.datasets);
  const steps = useMemo(() => stepsOf(page.app), [page.app]);
  const framed = useMemo(() => ({ ...page, datasets, embedded: true }), [page, datasets]);
  const runs = useRuns();
  // Text added here opens in its menu once it shows (layout/edit/insert.tsx).
  const send = useInsertFocus(useSend(runs?.edit), Array.isArray(layout) ? layout : undefined);
  const stopped = runs?.problem?.step === undefined ? runs?.problem?.text : undefined;
  return (
    <TilePageProvider value={framed}>
      <SharedScalesProvider>
        <DrawnProvider>
          <HandEdits edit={send}>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <p className="text-label text-fg-2">
                {runs === undefined
                  ? say("unchecked")
                  : "Steps run only when you run them. Once you publish, others see what your last run returned, without the code, and only the columns you pick."}
              </p>
              <Problem text={stopped} />
              <Steps steps={steps} runs={runs} send={send} />
            </div>
          </HandEdits>
        </DrawnProvider>
      </SharedScalesProvider>
    </TilePageProvider>
  );
}
