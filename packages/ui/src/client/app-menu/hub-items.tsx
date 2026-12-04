// A hub's "⋯" menu items (concept/interface.md#app-and-hub-pages): Pin to Home and Copy link for
// everyone, and for editors Edit hub, which asks the agent, since the agent changes hubs
// (concept/apps.md#hubs). They fit any shadcn dropdown menu.
import { pathOf, type HubSummary, type PinnedApp } from "@dipper/core/browser";
import { Link2Icon, PencilIcon, PinIcon, PinOffIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api as dipperApi, type Api } from "../api.ts";
import { usePageChat } from "../page-chat.ts";
import type { ShowToast } from "../components/toast.tsx";
import { copyLink, Item } from "./items.tsx";
import { useMenuWork } from "./work.ts";

export type HubPinCalls = Pick<Api, "pinHub" | "unpinHub">;

export interface HubMenuItemsProps {
  readonly hub: Pick<HubSummary, "id" | "title" | "can">;
  /** Whether the person pinned the hub to Home, from pin.list. */
  readonly pinned: boolean;
  /** True on the hub's own page: Copy link keeps its filters and open tab. */
  readonly current?: boolean;
  readonly notify: ShowToast;
  readonly onPinned: (pins: PinnedApp[]) => void;
  readonly api?: HubPinCalls;
}

/** What the agent is asked when an editor picks Edit hub. */
const editRequest = (hub: Pick<HubSummary, "id" | "title">): string =>
  `I want to change the hub "${hub.title}" (${hub.id}). Ask me what to change.`;

export function HubMenuItems(props: HubMenuItemsProps): ReactNode {
  const { hub, pinned, current = false, onPinned, notify, api = dipperApi } = props;
  const ask = usePageChat()?.ask;
  const pin = useMenuWork(api, `pin:hub:${hub.id}`, notify);
  const togglePin = (): void => {
    pin.run(async () => {
      onPinned(await (pinned ? api.unpinHub(hub.id) : api.pinHub(hub.id)));
    });
  };
  const copy = (): void => {
    const here = window.location.href;
    copyLink(current ? here : new URL(pathOf({ page: "hub", hub: hub.id }), here).href, notify);
  };
  return (
    <>
      <Item icon={pinned ? PinOffIcon : PinIcon} disabled={pin.busy} onSelect={togglePin}>
        {pinned ? "Unpin from Home" : "Pin to Home"}
      </Item>
      <Item icon={Link2Icon} onSelect={copy}>
        Copy link
      </Item>
      {hub.can.edit && ask !== undefined ? (
        <Item
          icon={PencilIcon}
          onSelect={() => {
            ask({ text: editRequest(hub) });
          }}
        >
          Edit hub
        </Item>
      ) : null}
    </>
  );
}
