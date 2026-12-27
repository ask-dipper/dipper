// One tab of a hub (concept/apps.md#hubs): the app drawn under the hub's tabs, with the hub's
// shared filters in place of the inputs they replace. The tab shows the published app. Its
// layout is edited on the app's own page.
import { type LiveApp, type ThemeResult, type Weekday, pathOf } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { Link } from "../../navigation/router.tsx";
import { useCallback, type ReactNode } from "react";
import type { Api, AppApi } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { usePublishedView, type HubSelection } from "../../hubs/published-view.tsx";
import { TabNav } from "../../hubs/tab-nav.tsx";
import { AppBody } from "../../app-view/app-view.tsx";

export interface HubTabProps extends HubSelection {
  readonly api: AppApi & Pick<Api, "getApp">;
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
}

export function HubTabView(props: HubTabProps): ReactNode {
  const { hub, tab, api } = props;
  // app.get counts an open, and the hub page opens afresh after the agent changes the hub.
  const load = useLoad(
    useCallback(async () => api.getApp(tab.app), [api, tab.app]),
    { followWrites: false },
  );
  return (
    <>
      <TabNav hub={hub} weekStart={props.weekStart} current={tab.app} />
      {load.state === "loaded" && "layout" in load.value ? (
        <Tab {...props} app={load.value} />
      ) : (
        <div className="flex flex-1 flex-col p-6">
          <Loaded load={load} skeleton={<Dipping />}>
            {() => <p className="text-body text-fg-2">This app was archived.</p>}
          </Loaded>
        </div>
      )}
    </>
  );
}

function Tab({ app, hub, tab, ...page }: HubTabProps & { readonly app: LiveApp }): ReactNode {
  const view = usePublishedView(app, page.weekStart, { hub, tab });
  if (app.workbook !== undefined) {
    return (
      <div className="p-6 text-body">
        <Link className="underline underline-offset-4" href={pathOf({ page: "app", app: tab.app })}>
          Open {app.title}
        </Link>
      </div>
    );
  }
  return (
    <AppBody {...page} app={view.app} state={view.state} titleInTopBar canEdit={app.can.edit} />
  );
}
