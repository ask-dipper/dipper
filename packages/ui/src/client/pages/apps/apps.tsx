// The Apps page (concept/interface.md, "Apps page"), for finding and opening any app or hub, not
// for bulk changes.
import { useCallback, type ReactNode } from "react";
import { Dipping } from "../../states/dipping.tsx";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { useLoad } from "../../data/load.ts";
import type { RowMenu } from "../../library/app-rows.tsx";
import type { HubMenu } from "../../library/hub-listing.tsx";
import { Library, type LibraryApi, type Viewer } from "../../library/library.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { NewAppMenu } from "./new-app-menu.tsx";
import { usePageTitle } from "../../states/title.ts";

/** The commands the page reads and restores apps with. Tests and stories pass their own. */
type AppsApi = LibraryApi &
  Pick<Api, "session" | "listApps" | "listHubs" | "calendar" | "createWorkbook" | "createDocument">;

interface AppsPageProps {
  readonly api?: AppsApi;
  /** Who is viewing. Without it, the page asks the session. */
  readonly person?: Viewer | undefined;
  /** Each row's "⋯" menu items. Without them, rows have no "⋯" button. */
  readonly menu?: RowMenu | undefined;
  /** A hub's "⋯" menu items, on its list. */
  readonly hubMenu?: HubMenu | undefined;
  /** The time "Updated …" counts from. */
  readonly now?: Date | undefined;
}

/** Editors and developers make apps, so they get Mine and the archive. */
const viewerOf = (session: Session): Viewer => ({
  email: session.current,
  editor: session.role === "editor" || session.role === "developer",
});

function useApps(api: AppsApi, person: Viewer | undefined) {
  const email = person?.email;
  const editor = person?.editor;
  return useLoad(
    useCallback(async () => {
      const viewer =
        email === undefined || editor === undefined
          ? api.session().then(viewerOf)
          : Promise.resolve({ email, editor });
      return Promise.all([viewer, api.listApps(), api.calendar(), api.listHubs()]);
    }, [api, email, editor]),
  );
}

export function AppsPage(props: AppsPageProps): ReactNode {
  const { api = dipperApi, person, menu, hubMenu, now } = props;
  usePageTitle("Apps");
  const load = useApps(api, person);
  if (load.state === "loading") {
    return <Dipping label="Opening Apps…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-8 pt-8 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold tracking-tight text-foreground">Apps</h1>
        {load.state === "loaded" && load.value[0].editor ? (
          <NewAppMenu create={api.createWorkbook} createDocument={api.createDocument} />
        ) : null}
      </div>
      {load.state === "failed" ? (
        <CardError message={load.message} onRetry={load.retry} heading="Couldn’t load the apps." />
      ) : null}
      {load.state === "loaded" ? (
        <Library
          apps={load.value[1]}
          hubs={load.value[3]}
          viewer={load.value[0]}
          timezone={load.value[2].timezone}
          api={api}
          now={now ?? new Date()}
          menu={menu}
          hubMenu={hubMenu}
        />
      ) : null}
    </main>
  );
}
