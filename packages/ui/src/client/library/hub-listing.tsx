// One hub on the Apps page (concept/interface.md, "Apps page"): its name and what it is for, Open
// hub, its "⋯" menu, and its apps in tab order.
import { pathOf, type AppSummary, type HubSummary } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Link } from "../navigation/router.tsx";
import { MoreMenu } from "../components/more-menu.tsx";
import { AppRows, type HubMenu, type RowContext } from "./app-rows.tsx";
import { EmptyCard } from "./listing.tsx";
import { Tile } from "../components/look.tsx";

export type { HubMenu };

interface HubListingProps {
  readonly hub: HubSummary;
  /** Every app the person can open. */
  readonly apps: readonly AppSummary[];
  readonly context: RowContext;
  readonly menu?: HubMenu | undefined;
}

function Menu({ hub, menu }: Pick<HubListingProps, "hub" | "menu">): ReactNode {
  return menu === undefined ? null : (
    <MoreMenu label={`Settings for ${hub.title}`}>{menu(hub)}</MoreMenu>
  );
}

export function HubListing({ hub, apps, context, menu }: HubListingProps): ReactNode {
  const byId = new Map(apps.map((app) => [app.id, app]));
  const tabs = hub.apps.flatMap((id) => byId.get(id) ?? []);
  return (
    <>
      <div className="flex items-start gap-3">
        <Tile look={hub} hub />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
            {hub.title} <span className="text-[14px] font-normal text-fg-3">{tabs.length}</span>
          </h2>
          {hub.description === undefined ? null : (
            <p className="text-[13px] text-fg-2">{hub.description}</p>
          )}
        </div>
        <Button asChild size="sm">
          <Link href={pathOf({ page: "hub", hub: hub.id })}>Open hub</Link>
        </Button>
        <Menu hub={hub} menu={menu} />
      </div>
      {tabs.length === 0 ? (
        <EmptyCard
          title="No apps to show."
          detail="This hub has no apps yet, or none of them are shared with you."
        />
      ) : (
        <AppRows apps={tabs} context={context} />
      )}
    </>
  );
}
