// The Apps page as the web app shows it: each row's "⋯" menu, and a hub's, holds the same items
// as the top bar's menu on its own page (concept/interface.md, "Apps page").
import type { ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { pinIds, pinnedHubs, usePins } from "../../data/pins.ts";
import { AppMenuProvider, useAppMenu } from "../../app-menu/context.tsx";
import { HubMenuItems } from "../../app-menu/hub-items.tsx";
import { AppMenuItems } from "../../app-menu/items.tsx";
import { AppsPage } from "./apps.tsx";

export function AppsWithMenus({ api = dipperApi }: { readonly api?: Api }): ReactNode {
  return (
    <AppMenuProvider api={api}>
      <ListWithMenus api={api} />
    </AppMenuProvider>
  );
}

function ListWithMenus({ api }: { readonly api: Api }): ReactNode {
  const { notify } = useAppMenu();
  const pins = usePins(api);
  const pinned = new Set(pinIds(pins).pinned);
  const hubs = new Set(pinnedHubs(pins));
  // A pin changes only the shared pins, which every list follows. Any other change from a menu,
  // such as a new icon or an archive, can move an app between lists, so the page reads its lists
  // again quietly, keeping what it shows until the answers come.
  const { setPinned } = pins;
  return (
    <AppsPage
      api={api}
      menu={(app) => (
        <AppMenuItems
          app={app}
          pinned={pinned.has(app.id)}
          onChanged={reportWrote}
          onPinned={setPinned}
          onArchived={reportWrote}
        />
      )}
      hubMenu={(hub) => (
        <HubMenuItems
          hub={hub}
          pinned={hubs.has(hub.id)}
          onPinned={setPinned}
          notify={notify}
          api={api}
        />
      )}
    />
  );
}
