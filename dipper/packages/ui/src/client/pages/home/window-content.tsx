// Keep filters local to a Home window. Full screen passes the same URL values as an app or hub,
// and the query results the window already has (data/dataset-cache.ts).
import {
  inputsFromSearch,
  inputsToSearch,
  listed,
  inputLabel,
  pathOf,
  tabInputs,
  type App,
  type LiveApp,
  type LiveHub,
  type HubTab,
  type ThemeResult,
  type CalendarResult,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Api, Inputs } from "../../api.ts";
import { AppBody, type InputState } from "../../app-view/app-view.tsx";
import { SandboxFrame } from "../../custom-app/sandbox-frame.tsx";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { WorkbookPage, workbookDisplay } from "../../workbook/page.tsx";
import { useDesk } from "./desk.ts";
import type { Destination } from "./surfaces.ts";

interface WindowProps {
  readonly source: Destination;
  readonly initial: Inputs;
  readonly report: (url: string) => void;
}
interface WindowPage extends CalendarResult {
  readonly api: Api;
  readonly theme: ThemeResult;
  readonly report: WindowProps["report"];
}
interface Selection {
  readonly hub: LiveHub;
  readonly tab: HubTab;
}
interface Opened {
  readonly page: WindowPage;
  readonly app: LiveApp;
  readonly selection?: Selection | undefined;
  readonly values: Inputs;
  readonly apply: (values: Inputs) => void;
  readonly reopen: () => void;
}

/** Zoomed out as far as the window says (zoomOf in frames.ts). */
const ZOOMED = "[zoom:var(--window-zoom)]";

function note({ hub, tab }: Selection): ReactNode {
  const labels = tab.unbound.map((name) => {
    const filter = hub.filters?.[name];
    return filter === undefined ? name : inputLabel(name, filter);
  });
  return labels.length ? (
    <p className="text-caption text-fg-3">
      {listed(labels)} {labels.length === 1 ? "doesn’t" : "don’t"} apply to this tab.
    </p>
  ) : null;
}

function useView({ app, page: { weekStart, report }, selection, values, apply }: Opened): {
  app: App;
  state: InputState;
} {
  const { hub, tab } = selection ?? {};
  const mapped = useMemo(
    () => (hub && tab ? tabInputs(app, hub.filters ?? {}, tab, weekStart) : undefined),
    [app, hub, tab, weekStart],
  );
  const url = useMemo(() => inputsToSearch(mapped?.shape ?? app, values), [app, values, mapped]);
  const inputs = useMemo(() => {
    const chosen = inputsFromSearch(mapped?.shape ?? app, url, weekStart);
    return mapped ? mapped.valuesOf(chosen) : chosen;
  }, [app, mapped, url, weekStart]);
  const path =
    hub && tab
      ? pathOf({ page: "hub", hub: hub.id, app: tab.app, search: url })
      : pathOf({ page: "app", app: app.id, search: url });
  useEffect(() => {
    report(path);
  }, [path, report]);
  const state = useMemo<InputState>(
    () => ({
      inputs,
      apply,
      change: (name, value) => {
        apply({ [mapped?.urlName(name) ?? name]: value });
      },
      ...(selection
        ? { hub: { id: selection.hub.id, title: selection.hub.title }, notes: note(selection) }
        : {}),
    }),
    [inputs, apply, mapped, selection],
  );
  return { app: mapped?.app ?? app, state };
}

function Published(props: Opened): ReactNode {
  const { page, app, reopen } = props;
  const view = useView(props);
  if (app.workbook) {
    // Not zoomed: a click on a zoomed grid lands on another cell, and a sheet scrolls instead.
    return (
      <WorkbookPage
        app={app.id}
        title={app.title}
        {...workbookDisplay(app.workbook, app.outputs, undefined)}
        latest={app.workbook.revision}
        editable={false}
        heading={null}
        reopen={reopen}
        timezone={page.timezone}
        api={page.api}
      />
    );
  }
  return (
    <div className={`flex min-h-0 flex-1 flex-col ${ZOOMED}`}>
      {app.custom ? (
        <SandboxFrame appId={app.id} title={app.title} isDraft={false} api={page.api} />
      ) : (
        <AppBody inWindow {...page} app={view.app} state={view.state} titleInTopBar />
      )}
    </div>
  );
}

interface OpenProps {
  readonly id: string;
  readonly page: WindowPage;
  readonly initial: Inputs;
  readonly selection?: Selection | undefined;
  readonly onInputs?: ((next: Inputs) => void) | undefined;
}
function Open({ id, page, selection, initial, onInputs }: OpenProps): ReactNode {
  const { api } = page;
  const { visited } = useDesk();
  const [revision, bump] = useState(0);
  const opened = useLoad(
    useCallback(async () => api.getApp(id), [api, id]),
    { again: revision, followWrites: false },
  );
  const [values, set] = useState(initial);
  const apply = useCallback((patch: Inputs) => {
    set((before) => ({ ...before, ...patch }));
  }, []);
  useEffect(() => {
    onInputs?.(values);
  }, [onInputs, values]);
  useEffect(() => {
    if (opened.state === "loaded") {
      visited();
    }
  }, [opened.state, visited]);
  return (
    <Loaded load={opened} heading="Couldn’t open this app.">
      {(app) =>
        "layout" in app ? (
          <Published
            page={page}
            app={app}
            selection={selection}
            values={values}
            apply={apply}
            reopen={() => {
              bump((value) => value + 1);
            }}
          />
        ) : (
          <p className="m-auto p-6 text-body text-fg-2">This app was archived.</p>
        )
      }
    </Loaded>
  );
}

function Hub({ hub, page }: { readonly hub: LiveHub; readonly page: WindowPage }): ReactNode {
  const [id, pick] = useState(hub.tabs[0]?.app);
  const [values, remember] = useState<Inputs>({});
  const tab = hub.tabs.find((each) => each.app === id);
  const selection = useMemo(() => (tab ? { tab, hub } : undefined), [tab, hub]);
  const keep = useCallback(
    (next: Inputs) => {
      remember(
        Object.fromEntries(
          Object.entries(next).filter(([name]) => Object.hasOwn(hub.filters ?? {}, name)),
        ),
      );
    },
    [hub],
  );
  return (
    <>
      <nav aria-label="Apps in this hub" className={`mx-6 mt-4 flex flex-wrap gap-1.5 ${ZOOMED}`}>
        {hub.tabs.map((each) => (
          <button
            type="button"
            key={each.app}
            aria-pressed={id === each.app}
            className="rounded-full px-3.5 py-1.5 text-label font-medium hover:bg-hover aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            onClick={() => {
              pick(each.app);
            }}
          >
            {each.title}
          </button>
        ))}
      </nav>
      {tab ? (
        <Open
          key={tab.app}
          id={tab.app}
          page={page}
          initial={values}
          onInputs={keep}
          selection={selection}
        />
      ) : (
        <p className="m-auto text-body text-fg-2">No apps to show.</p>
      )}
    </>
  );
}

function Body({
  page,
  source,
  initial,
}: {
  readonly page: WindowPage;
  readonly source: Destination;
  readonly initial: Inputs;
}): ReactNode {
  const { target, kind } = source;
  const load = useCallback(async () => page.api.getHub(target), [page.api, target]);
  const hub = useLoad(kind === "hub" ? load : undefined, { followWrites: false });
  if (kind === "app") {
    return <Open id={target} page={page} initial={initial} />;
  }
  return (
    <Loaded load={hub} heading="Couldn’t open this hub.">
      {(opened) => <Hub hub={opened} page={page} />}
    </Loaded>
  );
}

export default function WindowContent({ source, report, initial }: WindowProps): ReactNode {
  const { calendar, theme, api } = useDesk();
  return (
    <Loaded load={calendar}>
      {(clock) => (
        <Loaded load={theme}>
          {(colors) => (
            <Body
              page={{ ...clock, api, theme: colors, report }}
              source={source}
              initial={initial}
            />
          )}
        </Loaded>
      )}
    </Loaded>
  );
}
