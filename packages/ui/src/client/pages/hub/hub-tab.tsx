// One tab of a hub (concept/apps.md#hubs): the app drawn under the hub's tabs, with the hub's
// shared filters in place of the inputs they replace. The tab shows the published app. Its
// layout is edited on the app's own page.
import type { HubTab, LiveApp, LiveHub, ThemeResult, Weekday } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { pathOf } from "@dipper/core/browser";
import { StaleChoice } from "../../inputs/input-bar.tsx";
import { Link, useSearch } from "../../navigation/router.tsx";
import { useCallback, useMemo, type ReactNode } from "react";
import type { Api, AppApi } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { useInputs } from "../../data/use-inputs.ts";
import { tabInputs, type Filters } from "../../hubs/tab-inputs.ts";
import { TabNav } from "../../hubs/tab-nav.tsx";
import { inputLabel } from "../../inputs/label.ts";
import { AppBody, type InputState } from "../../app-view/app-view.tsx";

export interface HubTabProps {
  readonly hub: LiveHub;
  readonly tab: HubTab;
  readonly api: AppApi & Pick<Api, "getApp">;
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
}

const NO_FILTERS: Filters = {};

export function HubTabView(props: HubTabProps): ReactNode {
  const { hub, tab, api } = props;
  // app.get counts an open, and the hub page opens afresh after the agent changes the hub.
  const load = useLoad(
    useCallback(async () => api.getApp(tab.app), [api, tab.app]),
    { followWrites: false },
  );
  if (load.state === "loaded" && "layout" in load.value) {
    if (load.value.workbook !== undefined) {
      return (
        <>
          <TabNav hub={hub} weekStart={props.weekStart} current={tab.app} />
          <div className="p-6 text-sm">
            <Link
              className="underline underline-offset-4"
              href={pathOf({ page: "app", app: tab.app })}
            >
              Open {load.value.title}
            </Link>
          </div>
        </>
      );
    }
    return <Tab {...props} app={load.value} />;
  }
  return (
    <>
      <TabNav hub={hub} weekStart={props.weekStart} current={tab.app} />
      <div className="flex flex-1 flex-col p-6">
        <Loaded load={load} skeleton={<Dipping />}>
          {() => <p className="text-sm text-fg-2">This app was archived.</p>}
        </Loaded>
      </div>
    </>
  );
}

/** The hub's filters the app has no input for, said after the bar's controls. */
function Unbound({ filters, names }: { filters: Filters; names: readonly string[] }): ReactNode {
  const labels = names.map((name) => {
    const filter = filters[name];
    return filter === undefined ? name : inputLabel(name, filter);
  });
  return (
    <p className="self-center text-[12.5px] text-fg-3">
      {labels.join(", ")} {labels.length === 1 ? "doesn’t" : "don’t"} apply to this tab.
    </p>
  );
}

function Tab({ app, hub, tab, ...page }: HubTabProps & { readonly app: LiveApp }): ReactNode {
  const filters = hub.filters ?? NO_FILTERS;
  const mapped = useMemo(
    () => tabInputs(app, filters, tab, page.weekStart),
    [app, filters, tab, page.weekStart],
  );
  const [url, change, apply] = useInputs(mapped.shape, page.weekStart);
  const search = useSearch();
  const inputs = useMemo(() => mapped.valuesOf(url), [mapped, url]);
  const params = new URLSearchParams(search);
  const stale = Object.keys(mapped.app.inputs ?? {}).some((name) => {
    const key = mapped.urlName(name);
    // An older link may still spell a renamed filter with the app's own name.
    if (key !== name && params.has(name) && !Object.hasOwn(filters, name)) {
      return true;
    }
    if (tab.inputs[key] === name && app.inputs?.[name]?.locked === true) {
      return false;
    }
    return params.has(key) && (!Object.hasOwn(url, key) || inputs[name] !== url[key]);
  });
  const state = useMemo<InputState>(
    () => ({
      inputs,
      change: (name, value, options) => {
        change(mapped.urlName(name), value, options);
      },
      apply,
      hub: { id: hub.id, title: hub.title },
      notes: (
        <>
          {stale ? <StaleChoice /> : null}
          {tab.unbound.length === 0 ? null : <Unbound filters={filters} names={tab.unbound} />}
        </>
      ),
    }),
    [mapped, inputs, stale, change, apply, hub.id, hub.title, filters, tab.unbound],
  );
  return (
    <>
      <TabNav hub={hub} weekStart={page.weekStart} current={tab.app} />
      <AppBody {...page} app={mapped.app} state={state} titleInTopBar canEdit={app.can.edit} />
    </>
  );
}
