// Keep filters local to a Home window. Full screen passes the same URL values as an app or hub,
// and the query results the window already has (data/dataset-cache.ts).
import {
  pathOf,
  type LiveApp,
  type LiveHub,
  type ThemeResult,
  type CalendarResult,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Api, Inputs } from "../../api.ts";
import { AppBody } from "../../app-view/app-view.tsx";
import { usePublishedView, type HubSelection } from "../../hubs/published-view.tsx";
import { TabNav } from "../../hubs/tab-nav.tsx";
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
interface OpenProps {
  readonly id: string;
  readonly page: WindowPage;
  readonly initial: Inputs;
  readonly selection?: HubSelection | undefined;
  readonly onInputs?: ((next: Inputs) => void) | undefined;
}

interface Opened extends OpenProps {
  readonly app: LiveApp;
  readonly reopen: () => void;
}

/** Zoomed out as far as the window says (zoomOf in frames.ts). */
const ZOOMED = "[zoom:var(--window-zoom)]";

function Published({ page, app, reopen, selection, initial, onInputs }: Opened): ReactNode {
  const view = usePublishedView(app, page.weekStart, selection, { initial, report: onInputs });
  const { report } = page;
  const { scale } = useDesk();
  const search = view.params;
  useEffect(() => {
    report(
      selection
        ? pathOf({ page: "hub", hub: selection.hub.id, app: selection.tab.app, search })
        : pathOf({ page: "app", app: app.id, search }),
    );
  }, [report, selection, app.id, search]);
  if (app.workbook) {
    // Undo the big screen's zoom: a click on a zoomed grid lands on another cell, and a sheet
    // scrolls instead.
    return (
      <div className="flex min-h-0 flex-1 flex-col" style={{ zoom: 1 / scale }}>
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
      </div>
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

function Open(props: OpenProps): ReactNode {
  const {
    id,
    page: { api },
  } = props;
  const { visited } = useDesk();
  const [revision, bump] = useState(0);
  const opened = useLoad(
    useCallback(async () => api.getApp(id), [api, id]),
    { again: revision, followWrites: false },
  );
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
            {...props}
            app={app}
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
      <TabNav hub={hub} current={id} weekStart={page.weekStart} onPick={pick} />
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
