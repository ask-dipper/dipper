// The Apps page (concept/interface.md, "Apps page"), for finding and opening any app or hub, not
// for bulk changes.
import type { AppSummary } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Dipping } from "../../states/dipping.tsx";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { useLoadSaves } from "../../data/ahead.ts";
import { makesAnalyses } from "../../data/person.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import type { MenuCallbacks } from "../../app-menu/types.ts";
import type { HubMenu } from "../../library/app-rows.tsx";
import { Library, type LibraryApi, type Viewer } from "../../library/library.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { Link } from "../../navigation/router.tsx";
import { usePageTitle } from "../../states/title.ts";

/** The commands the page reads and restores apps with. Tests and stories pass their own. */
type AppsApi = LibraryApi & Pick<Api, "session" | "listApps" | "listHubs" | "calendar">;

interface AppsPageProps {
  readonly api?: AppsApi;
  /** Who is viewing. Without it, the page asks the session. */
  readonly person?: Viewer | undefined;
  /**
   * Each row's "⋯" menu items, and how they change the row at once. Without them, rows have no
   * "⋯" button.
   */
  readonly menu?: ((app: AppSummary, onSet: MenuCallbacks["onSet"]) => ReactNode) | undefined;
  /** A hub's "⋯" menu items, on its list. */
  readonly hubMenu?: HubMenu | undefined;
  /** The time "Updated …" counts from. */
  readonly now?: Date | undefined;
}

/** Editors and developers make apps, so they get Mine and the archive. */
const viewerOf = (session: Session): Viewer => ({
  email: session.current,
  editor: session.role === "editor" || session.role === "developer",
  makesAnalyses: makesAnalyses(session),
});

function useApps(api: AppsApi, person: Viewer | undefined) {
  const email = person?.email;
  const editor = person?.editor;
  const analyses = person?.makesAnalyses;
  return useLoad(
    useCallback(async () => {
      const viewer =
        email === undefined || editor === undefined
          ? api.session().then(viewerOf)
          : Promise.resolve({ email, editor, makesAnalyses: analyses });
      return Promise.all([viewer, api.listApps(), api.calendar(), api.listHubs()]);
    }, [api, email, editor, analyses]),
  );
}

export function AppsPage(props: AppsPageProps): ReactNode {
  const { api = dipperApi, person, menu, hubMenu, now } = props;
  usePageTitle("Apps");
  const { load, send } = useLoadSaves(useApps(api, person));
  const setting =
    (id: string): MenuCallbacks["onSet"] =>
    async (patch, save) =>
      send(
        ([viewer, apps, ...rest]) => [
          viewer,
          apps.map((app) => (app.id === id ? patch(app) : app)),
          ...rest,
        ],
        async () => {
          await save();
          reportWrote();
        },
      );
  if (load.state === "loading") {
    return <Dipping label="Opening Apps…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-8 pt-8 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-display font-bold tracking-tight text-foreground">Apps</h1>
        {load.state === "loaded" && load.value[0].editor ? (
          <Button asChild size="sm" className="gap-1.5">
            <Link href="/new">
              <PlusIcon aria-hidden="true" className="size-4" />
              New app
            </Link>
          </Button>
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
          menu={menu && ((app): ReactNode => menu(app, setting(app.id)))}
          hubMenu={hubMenu}
        />
      ) : null}
    </main>
  );
}
