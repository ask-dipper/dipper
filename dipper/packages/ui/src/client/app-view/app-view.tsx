// An app drawn: its filter bar and its layout, with its datasets and events loading. The app's
// page draws it with the input values in the URL, a view in a chat keeps them in memory, and a
// hub's tab hands it the values its shared filters set (pages/hub/hub-tab.tsx).
import type { DocumentFocus } from "@dipper/agent/browser";
import type { App, DraftView, ThemeResult, Weekday } from "@dipper/core/browser";
import { placedComponents, blocksOf, standardSections, withBlocks } from "@dipper/core/browser";
import { useCallback, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import type { AppApi, Inputs } from "../api.ts";
import { pageAsOf } from "../data/as-of.ts";
import { useReportOpenApp, type OpenApp } from "../data/open-app.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import { awaitedIds, ReadyProvider, useReady } from "../data/ready.tsx";
import { useDatasets } from "../data/use-datasets.ts";
import { useEvents } from "../data/use-events.ts";
import { useGaps } from "../data/use-gaps.ts";
import { useInputs, type ChangeInput } from "../data/use-inputs.ts";
import { CoverageProvider } from "../inputs/coverage.tsx";
import { CustomCardsProvider } from "../components/kinds/custom/context.ts";
import { EditProvider, type SendBatch, type SendOp } from "../data/app-edit.ts";
import {
  DocumentModeToggle,
  DocumentView,
  useDocumentMode,
  type DocumentViewMode,
} from "../document/document-view.tsx";
import { Layout } from "../layout/layout.tsx";
import { PageProvider, type Page } from "../page.ts";
import { useDark } from "../theme/mode.ts";
import { Insert, useInsertFocus } from "../layout/edit/insert.tsx";
import { AppActions } from "./app-actions.tsx";
import { EmptyApp } from "./empty-app.tsx";
import { FilterBar } from "./filter-bar.tsx";
import { PinnedBar } from "./pinned-bar.tsx";
import { PageSketchBar } from "./sketch-bar.tsx";

export interface AppViewProps {
  readonly app: App;
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
  readonly api: AppApi;
  readonly onInputsChange?: (inputs: Inputs) => void;
  /** The components a draft changed, to mark. */
  readonly changed?: ReadonlySet<string> | undefined;
  /**
   * The code the draft changes, so its custom components draw it
   * (components/kinds/custom/context.ts).
   */
  readonly code?: DraftView["code"] | undefined;
  /** Sends the op a gesture on the layout ends in, for an editor on the web page. */
  readonly edit?: SendOp | undefined;
  /** Sends several ops in one atomic app.edit call, such as copying a component with its datasets. */
  readonly editBatch?: SendBatch | undefined;
  /**
   * True on the web page, whose top bar names the app. The title then shows only in a PNG of the
   * app, which captures [data-app] alone and reveals [data-export-title] (core's render.ts).
   */
  readonly titleInTopBar?: boolean;
  /**
   * The app's own heading on its web page (app-heading.tsx): its icon, title, and "⋯" menu, in
   * place of the plain title. A PNG of the app shows it too.
   */
  readonly heading?: ReactNode;
  /** The live description, where settings changed after the app or draft was opened. */
  readonly headingDescription?: string | null | undefined;
  /** Whether the person can edit the app, and so ask Dipper to fill an empty one. */
  readonly canEdit?: boolean | undefined;
}

function displayedApp(app: App): App {
  const { layout } = app;
  if (!Array.isArray(layout)) {
    return app;
  }
  const sections = new Set(layout.filter((c) => c.type === "section").map((c) => c.id));
  if (!sections.size) {
    return app;
  }
  const blocks = blocksOf(layout);
  const fixed = standardSections(blocks, sections);
  return blocks === fixed ? app : { ...app, layout: withBlocks(layout, fixed) };
}

/** What the app's components and inputs share (page.ts), with its datasets and events loading. */
export function useAppPage(
  props: AppViewProps & { readonly inWindow?: boolean },
  inputs: Inputs,
): Page {
  const { theme, weekStart, timezone, api, changed, canEdit } = props;
  const app = useMemo(() => displayedApp(props.app), [props.app]);
  const datasets = useDatasets(app, inputs, api, { handsOver: props.inWindow === true });
  const events = useEvents(app, datasets, api);
  const gaps = useGaps(app, api);
  const slotMap = theme.colors;
  return useMemo<Page>(
    () => ({
      app,
      inputs,
      api,
      slotMap,
      datasets,
      weekStart,
      timezone,
      events,
      gaps,
      changed,
      canEdit,
    }),
    [app, inputs, api, slotMap, datasets, weekStart, timezone, events, gaps, changed, canEdit],
  );
}

/** The value of the app's first date input, for the chat's starters. None without one. */
function dateValue(app: AppViewProps["app"], inputs: Inputs): OpenApp["dates"] {
  const name = Object.entries(app.inputs ?? {}).find(([, { type }]) => type === "date_range")?.[0];
  return name === undefined ? undefined : { value: inputs[name] };
}

/** The app's input values, and how the filter bar and the agent change them. */
export interface InputState {
  readonly inputs: Inputs;
  readonly change: ChangeInput;
  /** Sets several values at once, on a web page. A view in a chat has none. */
  readonly apply?: OpenApp["apply"] | undefined;
  /** The hub whose tab draws the app. */
  readonly hub?: OpenApp["hub"];
  /** What the filter bar says after its controls, such as a hub filter that doesn't apply. */
  readonly notes?: ReactNode;
}

/**
 * The app with its filter bar and layout. Tests pass their own `api`. A view in a chat passes
 * `onInputsChange`, which keeps the inputs out of the URL (use-inputs.ts).
 */
export function AppView(props: AppViewProps): ReactNode {
  const { app, onInputsChange } = props;
  const [inputs, change, changeAll] = useInputs(app, props.weekStart, onInputsChange);
  // The web page tells the chat what is open. A view in a chat doesn't.
  const apply = onInputsChange === undefined ? changeAll : undefined;
  const state = useMemo(() => ({ inputs, change, apply }), [inputs, change, apply]);
  return <AppBody {...props} state={state} />;
}

/** Whether the app has a grid with no components on it. */
const isEmpty = (app: App): boolean =>
  app.document === undefined && Array.isArray(app.layout) && app.layout.length === 0;

/** The app's layout, document, or the words of an app with nothing on it. */
function Body({
  app,
  docMode,
  onDocModeChange,
  edit: send,
  editBatch,
  onSetDocumentFocus,
  canEdit,
}: Pick<AppViewProps, "app" | "edit" | "editBatch" | "canEdit"> & {
  readonly docMode: DocumentViewMode;
  readonly onDocModeChange: (next: DocumentViewMode) => void;
  readonly onSetDocumentFocus?: ((focus: DocumentFocus | undefined) => void) | undefined;
}): ReactNode {
  const edit = useInsertFocus(send, Array.isArray(app.layout) ? app.layout : undefined);
  if (app.document !== undefined) {
    return (
      <DocumentView
        document={app.document}
        mode={docMode}
        onModeChange={onDocModeChange}
        edit={send}
        editBatch={editBatch}
        onSetDocumentFocus={onSetDocumentFocus}
      />
    );
  }
  return isEmpty(app) ? (
    <>
      <EmptyApp canEdit={canEdit === true} />
      {edit ? <Insert edit={edit} y={0} empty /> : null}
    </>
  ) : (
    // Remembers which charts have drawn in, for as long as the app stays on the page.
    <DrawnProvider>
      <Layout layout={app.layout} edit={edit} />
    </DrawnProvider>
  );
}

type HeaderProps = Pick<AppViewProps, "app" | "heading" | "headingDescription" | "edit"> & {
  readonly titleInTopBar: boolean;
};

/**
 * The app's title, with a sketch's bar under it (sketch-bar.tsx). A heading of the app's own page
 * says the sketch's label in its row (sketch-status.tsx), so the bar keeps only the page's callouts.
 */
function Header(props: HeaderProps): ReactNode {
  return (
    <>
      <Title {...props} />
      <PageSketchBar app={props.app} edit={props.edit} inHeading={props.heading !== undefined} />
    </>
  );
}

/**
 * The app's title and description. On its own web page the heading names it; on a hub's tab the
 * top bar does, and the title shows only in a PNG; a view in a chat shows the plain title.
 */
function Title({ app, titleInTopBar, heading, headingDescription }: HeaderProps): ReactNode {
  const text = headingDescription === undefined ? app.description : headingDescription;
  const description =
    text === null || text === undefined ? null : <p className="text-body text-fg-2">{text}</p>;
  if (heading !== undefined) {
    return (
      <header className="flex flex-col gap-1">
        {heading}
        {description}
      </header>
    );
  }
  return (
    <header data-export-title hidden={titleInTopBar && description === null}>
      <h1 data-export-title hidden={titleInTopBar} className="text-headline font-semibold">
        {app.title}
      </h1>
      {description}
    </header>
  );
}

function useReportedApp(app: App, state: InputState): (focus: DocumentFocus | undefined) => void {
  const { inputs, apply, hub } = state;
  const components = useMemo(
    () => placedComponents(app).map(({ component: { id, title } }) => ({ id, title: title ?? id })),
    [app],
  );
  const dates = useMemo(() => dateValue(app, inputs), [app, inputs]);
  const docFocusRef = useRef<DocumentFocus | undefined>(undefined);
  const setDocumentFocus = useCallback((focus: DocumentFocus | undefined) => {
    docFocusRef.current = focus;
  }, []);
  const isDocument = app.document !== undefined;
  const open = useMemo<OpenApp | undefined>(
    () =>
      apply === undefined
        ? undefined
        : {
            app: { id: app.id, title: app.title },
            inputs,
            components,
            apply,
            hub,
            dates,
            ...(isDocument ? { document: { focus: () => docFocusRef.current ?? {} } } : {}),
          },
    [app.id, app.title, inputs, components, apply, hub, dates, isDocument],
  );
  useReportOpenApp(open);
  return setDocumentFocus;
}

/** The filter bar's buttons: a document's modes, and the exports, which go while editing. */
function filterBarTools(
  app: App,
  api: AppApi,
  editable: boolean,
  docMode: DocumentViewMode,
  onDocModeChange: (next: DocumentViewMode) => void,
): ReactNode {
  // A view in a chat has no exports.
  const exporting = editable || api.exportApp === undefined ? undefined : <AppActions />;
  if (app.document === undefined) {
    return exporting;
  }
  return (
    <>
      <DocumentModeToggle mode={docMode} editable={editable} onSelect={onDocModeChange} />
      {exporting}
    </>
  );
}

interface AppBodyProps extends AppViewProps {
  readonly state: InputState;
  /** A window on Home: the page has a main landmark, and Full screen takes over its results. */
  readonly inWindow?: boolean;
}
/** The app drawn with input values kept by whoever draws it. */
export function AppBody(props: AppBodyProps): ReactNode {
  const { app, theme, timezone, edit, titleInTopBar = false, heading, state } = props;
  const Container = props.inWindow === true ? "div" : "main";
  const { inputs, change, hub, notes } = state;
  const setDocumentFocus = useReportedApp(app, state);
  const page = useAppPage(props, inputs);
  const asOf = useMemo(() => pageAsOf(page.datasets), [page.datasets]);
  const ids = useMemo(() => awaitedIds(app), [app]);
  const [ready, report] = useReady(ids);
  // One component that fills the page, or the words of an empty app, take the page's height.
  const fill = !Array.isArray(app.layout) || isEmpty(app);
  // The series colors, which CSS can't pick by mode since theme.get sends them.
  const dark = useDark();
  const chart = dark ? theme.chart.dark : theme.chart.light;
  const colors: CSSProperties = chart;
  const { code } = props;
  const cards = useMemo(() => ({ change, code, chart }), [change, code, chart]);
  const [docMode, setDocMode] = useDocumentMode(edit !== undefined);
  const tools = filterBarTools(app, page.api, edit !== undefined, docMode, setDocMode);
  return (
    <PageProvider value={page}>
      <ReadyProvider value={report}>
        <Container className="flex flex-1 flex-col p-6">
          <div
            data-app={app.id}
            data-ready={ready ? "" : undefined}
            className={`flex flex-col gap-4 bg-background ${fill ? "flex-1" : ""}`}
            style={colors}
          >
            <Header {...props} titleInTopBar={titleInTopBar} />
            <CoverageProvider app={app} enabled={hub === undefined}>
              <PinnedBar on={titleInTopBar || heading !== undefined /* a web page */}>
                <EditProvider value={edit}>
                  <FilterBar
                    app={app}
                    onChange={change}
                    asOf={asOf}
                    timezone={timezone}
                    actions={tools}
                  >
                    {notes}
                  </FilterBar>
                </EditProvider>
              </PinnedBar>
              <CustomCardsProvider value={cards}>
                <Body
                  app={page.app}
                  docMode={docMode}
                  onDocModeChange={setDocMode}
                  edit={edit}
                  editBatch={props.editBatch}
                  onSetDocumentFocus={setDocumentFocus}
                  canEdit={props.canEdit}
                />
              </CustomCardsProvider>
            </CoverageProvider>
          </div>
        </Container>
      </ReadyProvider>
    </PageProvider>
  );
}
