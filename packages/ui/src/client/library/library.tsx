// The Apps page below its title: the rail, and the list it picks, which is every app and hub, one
// hub's apps, or the archive. The person's pins and the apps they opened load apart
// from the apps, so the list shows while they come, and the archive loads for editors only.
import type { AppSummary, HubSummary } from "@dipper/core/browser";
import { ArchiveIcon, LayoutGridIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { AskButton } from "../chat/ask-button.tsx";
import type { Load } from "../data/load.ts";
import { usePins, type Pins, type PinsApi } from "../data/pins.ts";
import type { RowMenu } from "./app-rows.tsx";
import { useArchive, type Archive, type ArchiveApi } from "./archive.ts";
import { Archived } from "./archived.tsx";
import { HubListing, type HubMenu } from "./hub-listing.tsx";
import { Listing, type ListingProps } from "./listing.tsx";
import { iconOf, inkOf } from "../components/look.tsx";
import { Rail, type RailEntry, type RailSection } from "../components/rail.tsx";
import { hrefOf, samePlace, useLibraryView, type LibraryView, type Place } from "./view.ts";

/** Who is viewing: their email, for Mine, and whether they're an editor, who gets the archive. */
export interface Viewer {
  readonly email: string | null;
  readonly editor: boolean;
}

/** The pins come from the store every reader of the same Api shares, so the page loads them once. */
export type LibraryApi = ArchiveApi & PinsApi;

export interface LibraryProps {
  readonly apps: readonly AppSummary[];
  readonly hubs?: readonly HubSummary[] | undefined;
  readonly viewer: Viewer;
  readonly timezone: string;
  readonly api: LibraryApi;
  readonly now: Date;
  readonly menu?: RowMenu | undefined;
  readonly hubMenu?: HubMenu | undefined;
}

/** A rail pick starts with every app in it: no filter or search. */
const go = (place: Place): LibraryView => ({ place, filter: "all", query: "" });

const NO_HUBS: readonly HubSummary[] = [];

const byTitle = (a: HubSummary, b: HubSummary): number =>
  a.title.localeCompare(b.title, "en-US", { sensitivity: "base" }) || a.id.localeCompare(b.id);

function sectionsOf(
  { apps, hubs, archived }: Archive,
  editor: boolean,
  current: Place,
): RailSection[] {
  const link = (place: Place) => ({
    href: hrefOf(go(place)),
    here: samePlace(place, current),
  });
  const all: RailEntry = {
    ...link({ kind: "all" }),
    label: "All apps",
    icon: LayoutGridIcon,
    count: apps.length + hubs.length,
  };
  const archive: RailEntry = {
    ...link({ kind: "archived" }),
    label: "Archived",
    icon: ArchiveIcon,
    count: archived.state === "loaded" ? archived.value.length : undefined,
  };
  const entries = hubs.toSorted(byTitle).map((hub): RailEntry => ({
    ...link({ kind: "hub", id: hub.id }),
    label: hub.title,
    icon: iconOf(hub, true),
    ink: inkOf(hub),
    count: hub.apps.length,
  }));
  return [
    { entries: [all] },
    ...(hubs.length === 0 ? [] : [{ heading: "Hubs", entries }]),
    ...(editor ? [{ divided: true, entries: [archive] }] : []),
  ];
}

/** The pinned apps and the pinned hubs, apart, since a hub's id may be an app's too. */
interface PinnedIds {
  readonly apps: ReadonlySet<string>;
  readonly hubs: ReadonlySet<string>;
}

/** The pinned ids, with Retry loading the store's lists again. */
function pinnedIds({ pinned, refresh }: Pins): Load<PinnedIds> {
  switch (pinned.state) {
    case "loading":
      return pinned;
    case "loaded": {
      const ids = (hub: boolean): Set<string> =>
        new Set(pinned.value.flatMap(({ id, kind }) => ((kind === "hub") === hub ? [id] : [])));
      return { state: "loaded", value: { apps: ids(false), hubs: ids(true) } };
    }
    case "failed":
      return { ...pinned, retry: refresh };
  }
}

const NO_PINS: PinnedIds = { apps: new Set(), hubs: new Set() };

function useMarks(api: LibraryApi) {
  const store = usePins(api);
  const opened =
    store.recent.state === "failed" ? { ...store.recent, retry: store.refresh } : store.recent;
  const all = useMemo(() => pinnedIds(store), [store]);
  const pins: Load<ReadonlySet<string>> =
    all.state === "loaded" ? { state: "loaded", value: all.value.apps } : all;
  return { pins, opened, pinned: all.state === "loaded" ? all.value : NO_PINS };
}

/** What the agent is asked for a new hub. It asks what to call it and which apps go in. */
const NEW_HUB = "Make a new hub. Ask me what to call it and which apps go in it.";

/** New hub, for editors with a chat: the agent makes the hub's draft. */
function NewHub({ editor }: { readonly editor: boolean }): ReactNode {
  return (
    <AskButton
      allowed={editor}
      request={NEW_HUB}
      label="New hub"
      variant="ghost"
      className="justify-start gap-2.5 px-2.5 text-fg-2"
    />
  );
}

interface PickedProps {
  readonly view: LibraryView;
  readonly archive: Archive;
  readonly listing: Omit<ListingProps, "apps" | "hubs">;
  readonly clock: { readonly now: Date; readonly timezone: string };
  readonly hubMenu: HubMenu | undefined;
}

/** The list the rail picked. A hub that isn't there, such as a hidden one, reads as every app. */
function Picked({ view, archive, listing, clock, hubMenu }: PickedProps): ReactNode {
  const { place } = view;
  const { apps, hubs } = archive;
  if (place.kind === "archived") {
    return <Archived {...archive} clock={clock} />;
  }
  const hub = place.kind === "hub" ? hubs.find(({ id }) => id === place.id) : undefined;
  if (hub !== undefined) {
    return <HubListing hub={hub} apps={apps} context={listing.context} menu={hubMenu} />;
  }
  return <Listing {...listing} apps={apps} hubs={hubs} />;
}

export function Library(props: LibraryProps): ReactNode {
  const { api, viewer, now, timezone, menu, hubs = NO_HUBS } = props;
  const [view, change, search] = useLibraryView(viewer.editor);
  const { pins, opened, pinned } = useMarks(api);
  const archive = useArchive(api, viewer.editor, { apps: props.apps, hubs });
  const context = useMemo(
    () => ({
      email: viewer.email,
      pinned: pinned.apps,
      pinnedHubs: pinned.hubs,
      now,
      timezone,
      menu,
      hubMenu: props.hubMenu,
    }),
    [viewer.email, pinned, now, timezone, menu, props.hubMenu],
  );
  return (
    <div className="grid items-start gap-6 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
      <div className="flex flex-col">
        <Rail
          label="App lists"
          className="gap-5.5"
          sections={sectionsOf(archive, viewer.editor, view.place)}
        />
        <NewHub editor={viewer.editor} />
      </div>
      <section className="flex min-w-0 flex-col gap-4">
        <Picked
          view={view}
          archive={archive}
          listing={{ view, change, search, editor: viewer.editor, pins, opened, context }}
          clock={{ now, timezone }}
          hubMenu={props.hubMenu}
        />
      </section>
    </div>
  );
}
