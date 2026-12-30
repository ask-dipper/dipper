// An answer the agent showed (concept/chat.md#answers): a chart or table drawn by the governed
// components apps use, a "..." menu in its top-right corner headed by the plain line describing its
// query, and under it the "as of" time and a link to the published app it is from if any. The rows are the ones saved with the
// conversation, so the card draws the same answer every time.
import {
  ANSWER,
  custom,
  pathOf,
  readsDataset,
  type CustomComponent,
  type DataComponent,
  type DatasetResult,
} from "@dipper/core/browser";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { AppApi } from "../api.ts";
import { ComponentView } from "../components/kinds/component.tsx";
import { DrawnScope } from "../components/draw-in.tsx";
import { Loaded } from "../states/loaded.tsx";
import { useAction, type Action } from "../data/action.ts";
import { CustomCardsProvider } from "../components/kinds/custom/context.ts";
import { drawingOf } from "../components/kinds/index.ts";
import { AsOfTime } from "../components/as-of-time.tsx";
import { PageProvider, type Page } from "../page.ts";
import { Link } from "../navigation/router.tsx";
import { useDark } from "../theme/mode.ts";
import { AnswerMenu, DownloadStatus } from "./answer-menu.tsx";
import { useAnswerTools, type AnswerTools, type Look } from "./answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

const SAVED = "An answer's rows are saved with its conversation.";
const refuse = async (): Promise<never> => Promise.reject(new Error(SAVED));

type Drawable = DataComponent | CustomComponent;

/** An answer reads nothing after it is saved: its dataset's rows are already on the page. */
const NO_READS: AppApi = { runDataset: refuse, options: refuse };

/** The code of a shared component comes by its name, since the answer is in no app. */
function readsOf(component: Drawable, bundleShared: AnswerTools["bundleShared"]): AppApi {
  return !custom.is(component) || bundleShared === undefined
    ? NO_READS
    : { ...NO_READS, bundleComponent: async () => bundleShared(component.source) };
}

/** An answer has no filters for its code to change. */
const noChange = (): void => undefined;

/** The component the answer's app holds, which fills its layout. */
function componentOf(answer: ShownAnswer): Drawable | undefined {
  const fill = Array.isArray(answer.app.layout) ? undefined : answer.app.layout.fill;
  return fill !== undefined && (readsDataset(fill) || custom.is(fill)) ? fill : undefined;
}

/** The same dataset as a table of every column. */
function asTable(component: Drawable): DataComponent {
  const title = component.title === undefined ? {} : { title: component.title };
  return { type: "table", id: component.id, dataset: ANSWER, ...title };
}

/** The rows, marked when something worked them out. Older conversations kept no mark. */
function markedResult({ analysis, result }: ShownAnswer): DatasetResult {
  return analysis === undefined || result.ungoverned !== undefined
    ? result
    : { ...result, ungoverned: { warnings: result.note === null ? [] : [result.note] } };
}

interface AnswerCardProps {
  readonly answer: ShownAnswer;
  /** The call that made the answer, which names it to the server. */
  readonly callId: string;
  /** How many rows a table shows where the card is drawn for a PNG (page.ts). */
  readonly fileRows?: number | undefined;
}

export function AnswerCard({ answer, callId, fileRows }: AnswerCardProps): ReactNode {
  const { look } = useAnswerTools();
  return (
    <Loaded load={look}>
      {(value) => <Drawn answer={answer} callId={callId} look={value} fileRows={fileRows} />}
    </Loaded>
  );
}

function useCards(theme: Look["theme"], callId: string) {
  const { conversation } = useAnswerTools();
  // The series colors, which CSS can't pick by mode since theme.get sends them.
  const dark = useDark();
  const chart = dark ? theme.chart.dark : theme.chart.light;
  const colors: CSSProperties = chart;
  const cards = useMemo(
    () => ({
      change: noChange,
      chart,
      answer: conversation === undefined ? undefined : { conversation, call: callId },
    }),
    [chart, conversation, callId],
  );
  return { colors, cards };
}

function Drawn({ answer, callId, look, fileRows }: AnswerCardProps & { look: Look }): ReactNode {
  const { theme, weekStart, timezone } = look;
  const { bundleShared } = useAnswerTools();
  const component = useMemo(() => componentOf(answer), [answer]);
  const [table, setTable] = useState(false);
  const file = useAction({ again: true });
  const page = useMemo<Page>(
    () => ({
      app: answer.app,
      inputs: {},
      api: component === undefined ? NO_READS : readsOf(component, bundleShared),
      slotMap: theme.colors,
      datasets: new Map([[ANSWER, { state: "loaded", value: markedResult(answer) }]]),
      weekStart,
      timezone,
      saved: true,
      savedGrouping: answer.analysis?.grouping,
      fileRows,
    }),
    [answer, component, bundleShared, theme.colors, weekStart, timezone, fileRows],
  );
  const { colors, cards } = useCards(theme, callId);
  if (component === undefined) {
    return null;
  }
  const shown = table ? asTable(component) : component;
  return (
    <section aria-label={answer.line} className="flex min-w-0 flex-col gap-1.5" style={colors}>
      {/* The card's own title row leaves room for the menu in its top-right corner. */}
      <div className="group/answer relative min-w-0 [&_[data-component]>header]:pr-7">
        <PageProvider value={page}>
          <CustomCardsProvider value={cards}>
            <div data-answer={callId} className={answerHeight(shown, fileRows)}>
              {/* Two answers' charts share a name, and each draws in once (draw-in.tsx). */}
              <DrawnScope id={callId}>
                <ComponentView component={shown} />
              </DrawnScope>
            </div>
          </CustomCardsProvider>
        </PageProvider>
        <div className={corner(file.busy)}>
          <AnswerMenu
            answer={answer}
            callId={callId}
            table={component.type === "table" ? undefined : table}
            onTable={setTable}
            custom={custom.is(component)}
            file={file}
          />
        </div>
      </div>
      <Below answer={answer} timezone={timezone} file={file} />
    </section>
  );
}

/** A table for a PNG is as tall as its rows, since a file can't scroll. */
const answerHeight = (shown: Drawable, fileRows: number | undefined): string | undefined =>
  fileRows !== undefined && shown.type === "table"
    ? "flex flex-col"
    : drawingOf(shown).answerHeight;

/**
 * Where the menu sits: the card's top-right corner, level with its title. With a mouse it shows on
 * hover, on focus, while open, and while a download runs. A touch screen always shows it.
 */
const corner = (busy: boolean): string =>
  `absolute top-4 right-4 transition-opacity group-hover/answer:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 ${busy ? "" : "[@media(hover:hover)]:opacity-0"}`;

interface BelowProps {
  readonly answer: ShownAnswer;
  readonly timezone: string;
  readonly file: Action;
}

/** The line under the card: the "as of" time, the app it is from, and the status of a download. */
function Below({ answer, timezone, file }: BelowProps): ReactNode {
  const { asOf, source } = answer;
  if (asOf === null && source === undefined && !file.busy && file.problem === undefined) {
    return null;
  }
  return (
    <div className="flex min-w-0 items-start gap-2 text-caption text-fg-2">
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
      <DownloadStatus file={file} />
    </div>
  );
}
