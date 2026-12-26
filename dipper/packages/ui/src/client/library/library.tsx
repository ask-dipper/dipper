// The Apps page below its title: the rail, and the list it picks, which is every app and hub, one
// hub's apps, or the archive. The person's pins and the apps they opened load apart
// from the apps, so the list shows while they come, and the archive loads for editors only.
import type { AppSummary, HubSummary } from "@dipper/core/browser";
import { ArchiveIcon, LayoutGridIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { AskButton } from "../chat/ask-button.tsx";
import type { Api } from "../api.ts";
import type { Load } from "../data/load.ts";
import { pinIds, pinnedHubs, usePins, type PinsApi } from "../data/pins.ts";
import type { HubMenu, RowMenu } from "./app-rows.tsx";
import { useArchive, type Archive, type ArchiveApi } from "./archive.ts";
import { Archived } from "./archived.tsx";
import { HubListing } from "./hub-listing.tsx";
import { Listing, type ListingProps } from "./listing.tsx";
import { iconOf, inkOf } from "../components/look.tsx";
import { Rail, type RailEntry, type RailSection } from "../components/rail.tsx";
import { hrefOf, samePlace, useLibraryView, type LibraryView, type Place } from "./view.ts";

/** Who is viewing: their email, for Mine, and whether they're an editor, who gets the archive. */
export interface Viewer {
  readonly email: string | null;
  readonly editor: boolean;
  /** Whether the person can make an analysis. */
  readonly makesAnalyses?: boolean | undefined;
}

/** The pins come from the store every reader of the same Api shares, so the page loads them once. */
export type LibraryApi = ArchiveApi & PinsApi & Pick<Api, "renameFolder">;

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

function useMarks(api: LibraryApi) {
  const store = usePins(api);
  // The store's failures carry no retry of their own.
  const retrying = <T,>(load: Load<T>): Load<T> =>
    load.state === "failed" ? { ...load, retry: store.refresh } : load;
  const pinned = useMemo(
    () => ({ apps: new Set(pinIds(store).pinned), hubs: new Set(pinnedHubs(store)) }),
    [store],
  );
  return { pins: retrying(store.pinned), opened: retrying(store.recent), pinned };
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
}

/** The list the rail picked. A hub that isn't there, such as a hidden one, reads as every app. */
function Picked({ view, archive, listing }: PickedProps): ReactNode {
  const { place } = view;
  const { apps, hubs } = archive;
  if (place.kind === "archived") {
    return <Archived {...archive} clock={listing.context} />;
  }
  const hub = place.kind === "hub" ? hubs.find(({ id }) => id === place.id) : undefined;
  if (hub !== undefined) {
    return <HubListing hub={hub} apps={apps} context={listing.context} />;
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
      renameFolder: viewer.editor ? api.renameFolder : undefined,
    }),
    [viewer.email, viewer.editor, api, pinned, now, timezone, menu, props.hubMenu],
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
        />
      </section>
    </div>
  );
}
