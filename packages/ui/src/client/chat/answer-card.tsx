// An answer the agent showed (concept/chat.md#answers): a chart or table drawn by the governed
// components apps use, a "..." menu in its top-right corner headed by the plain line describing its
// query, and under it the "as of" time and a link to the published app it is from if any. The rows are the ones saved with the
// conversation, so the card draws the same answer every time.
import { ANSWER, pathOf, readsDataset, type DataComponent } from "@dipper/core/browser";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { AppApi } from "../api.ts";
import { ComponentView } from "../components/kinds/component.tsx";
import { DrawnScope } from "../components/draw-in.tsx";
import { Loaded } from "../states/loaded.tsx";
import { useAction, type Action } from "../data/action.ts";
import { drawingOf } from "../components/kinds/index.ts";
import { AsOfTime } from "../components/as-of-time.tsx";
import { PageProvider, type Page } from "../page.ts";
import { Link } from "../navigation/router.tsx";
import { useDark } from "../theme/mode.ts";
import { AnswerMenu, PngStatus } from "./answer-menu.tsx";
import { useAnswerTools, type Look } from "./answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

const SAVED = "An answer's rows are saved with its conversation.";
const refuse = async (): Promise<never> => Promise.reject(new Error(SAVED));

/** An answer reads nothing after it is saved: its dataset's rows are already on the page. */
const NO_READS: AppApi = { runDataset: refuse, options: refuse };

/** The component the answer's app holds, which fills its layout. */
function componentOf(answer: ShownAnswer): DataComponent | undefined {
  const fill = Array.isArray(answer.app.layout) ? undefined : answer.app.layout.fill;
  return fill !== undefined && readsDataset(fill) ? fill : undefined;
}

/** The same dataset as a table of every column. */
function asTable(component: DataComponent): DataComponent {
  const title = component.title === undefined ? {} : { title: component.title };
  return { type: "table", id: component.id, dataset: ANSWER, ...title };
}

interface AnswerCardProps {
  readonly answer: ShownAnswer;
  /** The call that made the answer, which names it to the server. */
  readonly callId: string;
}

export function AnswerCard({ answer, callId }: AnswerCardProps): ReactNode {
  const { look } = useAnswerTools();
  return (
    <Loaded load={look}>{(value) => <Drawn answer={answer} callId={callId} look={value} />}</Loaded>
  );
}

function Drawn({ answer, callId, look }: AnswerCardProps & { look: Look }): ReactNode {
  const { theme, weekStart, timezone } = look;
  const [table, setTable] = useState(false);
  const png = useAction({ again: true });
  const page = useMemo<Page>(
    () => ({
      app: answer.app,
      inputs: {},
      api: NO_READS,
      slotMap: theme.colors,
      datasets: new Map([[ANSWER, { state: "loaded", value: answer.result }]]),
      weekStart,
      timezone,
      savedGrouping: answer.analysis?.grouping,
    }),
    [answer, theme.colors, weekStart, timezone],
  );
  // The series colors, which CSS can't pick by mode since theme.get sends them.
  const dark = useDark();
  const colors: CSSProperties = dark ? theme.chart.dark : theme.chart.light;
  const component = componentOf(answer);
  if (component === undefined) {
    return null;
  }
  const shown = table ? asTable(component) : component;
  return (
    <section aria-label={answer.line} className="flex min-w-0 flex-col gap-1.5" style={colors}>
      {/* The card's own title row leaves room for the menu in its top-right corner. */}
      <div className="group/answer relative min-w-0 [&_[data-component]>header]:pr-7">
        <PageProvider value={page}>
          <div data-answer={callId} className={drawingOf(shown).answerHeight}>
            {/* Two answers' charts share a name, and each draws in once (draw-in.tsx). */}
            <DrawnScope id={callId}>
              <ComponentView component={shown} />
            </DrawnScope>
          </div>
        </PageProvider>
        <div className={corner(png.busy)}>
          <AnswerMenu
            answer={answer}
            callId={callId}
            table={component.type === "table" ? undefined : table}
            onTable={setTable}
            png={png}
          />
        </div>
      </div>
      {answer.analysis === undefined ? null : <AnalysisLabel note={answer.result.note} />}
      <Below answer={answer} timezone={timezone} png={png} />
    </section>
  );
}

function AnalysisLabel({ note }: { readonly note: string | null }): ReactNode {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded bg-sunken px-2 py-1 font-medium">Analysis</span>
      {note === null ? null : <span className="text-fg-2">{note}</span>}
    </p>
  );
}

/**
 * Where the menu sits: the card's top-right corner, level with its title. With a mouse it shows on
 * hover, on focus, while open, and while a PNG is drawn. A touch screen always shows it.
 */
const corner = (busy: boolean): string =>
  `absolute top-4 right-4 transition-opacity group-hover/answer:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 ${busy ? "" : "[@media(hover:hover)]:opacity-0"}`;

interface BelowProps {
  readonly answer: ShownAnswer;
  readonly timezone: string;
  readonly png: Action;
}

/** The line under the card: the "as of" time, the app it is from, and what the PNG is doing. */
function Below({ answer, timezone, png }: BelowProps): ReactNode {
  const { asOf, source } = answer;
  if (asOf === null && source === undefined && !png.busy && png.problem === undefined) {
    return null;
  }
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs text-fg-2">
      <p className="min-w-0 flex-1 wrap-anywhere">
        {asOf === null ? null : <AsOfTime asOf={asOf} timezone={timezone} />}
        {source === undefined ? null : (
          <>
            {asOf === null ? "From " : " · From "}
            <Link href={pathOf({ page: "app", app: source.app })} className="underline">
              {source.title}
            </Link>
          </>
        )}
      </p>
      <PngStatus png={png} />
    </div>
  );
}
