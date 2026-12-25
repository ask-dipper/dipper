// A hub's page (concept/interface.md#app-and-hub-pages): its name and "⋯" menu in the top bar,
// its apps as tabs, and the open tab's app under the hub's shared filters. The agent changes a hub,
// so the page only reads it.
import { pathOf, type LiveHub } from "@dipper/core/browser";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../../vendor/shadcn/dropdown-menu.tsx";
import type { ReactNode } from "react";
import type { Api } from "../../api.ts";
import { menuPins, usePins, type PinsApi } from "../../data/pins.ts";
import { Link } from "../../navigation/router.tsx";
import { TopBarTitle } from "../../shell/slot.tsx";
import { usePageTitle } from "../../states/title.ts";
import { UnavailablePage } from "../../states/unavailable.tsx";
import { useToast } from "../../components/toast.tsx";
import { HubMenuItems, type HubPinCalls } from "../../app-menu/hub-items.tsx";
import { HubTabView, type HubTabProps } from "./hub-tab.tsx";

/** The commands the page reads a hub with. Tests pass their own. */
export type PageApi = HubTabProps["api"] &
  Pick<Api, "getHub" | "theme" | "calendar"> &
  HubPinCalls &
  PinsApi;

interface OpenedHubProps {
  readonly hub: LiveHub;
  readonly app: string | undefined;
  readonly page: Omit<HubTabProps, "hub" | "tab"> & { readonly api: PageApi };
}

/**
 * The hub, with its name and menu in the top bar. A pin goes to the store search and Home read
 * (data/pins.ts), so they show it too.
 */
export function OpenedHub({ hub, app, page }: OpenedHubProps): ReactNode {
  const { api } = page;
  const pins = usePins(api);
  const [toast, notify] = useToast();
  usePageTitle(hub.title);
  const tab = app === undefined ? hub.tabs[0] : hub.tabs.find((each) => each.app === app);
  const menu = (
    <>
      <HubMenuItems
        hub={hub}
        pinned={menuPins(pins)?.hubs.has(hub.id)}
        current
        onPinned={pins.setPinned}
        notify={notify}
        api={api}
      />
      {tab === undefined ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild className="rounded-control px-2.5 py-1.5 text-label">
            <Link href={pathOf({ page: "app", app: tab.app })}>Open {tab.title} on its own</Link>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
  return (
    <>
      <TopBarTitle title={hub.title} menu={menu} />
      <OpenTab hub={hub} app={app} tab={tab} page={page} />
      {toast}
    </>
  );
}

type OpenTabProps = Pick<OpenedHubProps, "hub" | "app" | "page"> & {
  readonly tab: HubTabProps["tab"] | undefined;
};

/** The open tab's app, or why there is none to show. */
function OpenTab({ hub, app, tab, page }: OpenTabProps): ReactNode {
  if (tab !== undefined) {
    return <HubTabView key={tab.app} hub={hub} tab={tab} {...page} />;
  }
  // A link to an app that isn't one of the hub's tabs, or that is hidden from the person.
  if (app !== undefined) {
    return <UnavailablePage />;
  }
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-headline font-semibold">No apps to show</h1>
      <p className="text-body text-fg-2">
        This hub has no apps yet, or none of them are shared with you.
      </p>
    </main>
  );
}
