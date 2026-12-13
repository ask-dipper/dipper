// The Apps page (concept/interface.md, "Apps page"), for finding and opening any app or hub, not
// for bulk changes.
import { PlusIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { usePageChat } from "../../page-chat.ts";
import { useLoad } from "../../data/load.ts";
import { RowsSkeleton, type RowMenu } from "../../library/app-rows.tsx";
import type { HubMenu } from "../../library/hub-listing.tsx";
import { Library, type LibraryApi, type Viewer } from "../../library/library.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { LOADING_BLOCK } from "../../states/skeleton.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { NewSpreadsheet } from "./new-spreadsheet.tsx";
import { usePageTitle } from "../../states/title.ts";

export type { Viewer } from "../../library/library.tsx";

/** The commands the page reads and restores apps with. Tests and stories pass their own. */
type AppsApi = LibraryApi &
  Pick<Api, "session" | "listApps" | "listHubs" | "calendar" | "createWorkbook">;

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

/** The rail and the list, in gray, while the apps load. */
function PageSkeleton(): ReactNode {
  return (
    <div className="grid items-start gap-6 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
      <div aria-hidden="true" className={cn(LOADING_BLOCK, "h-9 rounded-control")} />
      <RowsSkeleton />
    </div>
  );
}

/** What the agent is asked for a new app. It asks what the app should show, then makes its draft. */
const NEW_APP = "I'd like to make a new app. Ask me what it should show.";

/**
 * New app, for editors with a chat: it opens the chat on a new conversation, where the person says
 * what they want and the agent makes the app's draft.
 */
function NewApp(): ReactNode {
  const ask = usePageChat()?.ask;
  return ask === undefined ? null : (
    <Button
      type="button"
      size="sm"
      className="gap-1.5"
      onClick={() => {
        ask({ text: NEW_APP });
      }}
    >
      <PlusIcon aria-hidden="true" className="size-4" />
      New app
    </Button>
  );
}

export function AppsPage(props: AppsPageProps): ReactNode {
  const { api = dipperApi, person, menu, hubMenu, now } = props;
  usePageTitle("Apps");
  const load = useApps(api, person);
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold tracking-tight text-foreground">Apps</h1>
        {load.state === "loaded" && load.value[0].editor ? (
          <div className="flex flex-wrap items-center gap-2">
            <NewSpreadsheet create={api.createWorkbook} />
            <NewApp />
          </div>
        ) : null}
      </div>
      {load.state === "loading" ? <PageSkeleton /> : null}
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
