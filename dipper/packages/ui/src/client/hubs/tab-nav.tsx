// A hub's tabs (concept/interface.md#app-and-hub-pages): one button for each app, in the hub's
// order. A tab's link keeps the values of the hub's filters, so they carry from tab to tab, and
// drops the values of the app's own inputs.
import {
  inputsFromSearch,
  inputsToSearch,
  pathOf,
  type HubTab,
  type LiveHub,
  type Weekday,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Selection } from "../components/selection.tsx";
import { Link, useSearch } from "../navigation/router.tsx";

interface TabNavProps {
  readonly hub: Pick<LiveHub, "id" | "filters" | "tabs">;
  /** The open tab's app. */
  readonly current: string;
  readonly weekStart: Weekday;
}

/** A tab's address, with the filter values in the page's address. */
function tabPath(hub: TabNavProps["hub"], tab: HubTab, search: string, weekStart: Weekday): string {
  const shape = { inputs: hub.filters ?? {} };
  const values = inputsFromSearch(shape, new URLSearchParams(search), weekStart);
  return pathOf({
    page: "hub",
    hub: hub.id,
    app: tab.app,
    search: inputsToSearch(shape, values),
  });
}

const TAB =
  "relative isolate transition-colors duration-150 rounded-full px-3.5 py-1.5 text-[13px] font-medium";

/** The tab links follow the current filters in the address. */
export function TabNav({ hub, current, weekStart }: TabNavProps): ReactNode {
  const search = useSearch();
  return (
    <nav aria-label="Apps in this hub" className="mx-6 mt-4 flex flex-wrap gap-1.5">
      {hub.tabs.map((tab) => {
        const open = tab.app === current;
        return (
          <Link
            key={tab.app}
            href={tabPath(hub, tab, search, weekStart)}
            aria-current={open ? "page" : undefined}
            title={tab.description}
            className={`${TAB} ${
              open
                ? "text-primary-foreground"
                : "bg-hover text-fg-2 hover:bg-sunken hover:text-foreground"
            }`}
          >
            {open ? (
              <Selection
                group={`hub-${hub.id}`}
                className="inset-0 -z-10 rounded-full bg-primary"
              />
            ) : null}
            {tab.title}
          </Link>
        );
      })}
    </nav>
  );
}
