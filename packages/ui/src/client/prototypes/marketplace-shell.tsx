// Storybook only. Put Discover in the real shell without changing Dipper’s routes or top bar.
import { Compass } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  APPS_NOW,
  MAYA,
  SAMPLE_APPS,
  SAMPLE_ARCHIVED,
  SAMPLE_PINS,
  SAMPLE_RECENT,
  sampleApi,
} from "../../../stories/sample.ts";
import { appSummary } from "../../../test/client/fake-api.ts";
import { demoChat, StartProvider } from "./marketplace-chat.ts";
import { DraftEditor, draftId, draftPath, type DemoDraft } from "./marketplace-draft.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Selection } from "../components/selection.tsx";
import { Link, navigate, usePathname, useSearch, type Route } from "../navigation/router.tsx";
import type { Api } from "../api.ts";
import { Shell } from "../shell/shell.tsx";
import { catalog, type Entry, type Role } from "./marketplace-catalog.ts";

const api = sampleApi({
  listApps: async () => Promise.resolve(SAMPLE_APPS),
  listArchivedApps: async () => Promise.resolve(SAMPLE_ARCHIVED),
  listHubs: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve(SAMPLE_PINS),
  recentApps: async () => Promise.resolve(SAMPLE_RECENT),
  calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "America/New_York" }),
  signOut: async () => Promise.resolve(),
});

export function DiscoverShell({
  story,
  role,
  children,
  drafts,
  saveDraft,
  customize,
  pagesFor,
  trading,
}: {
  trading: boolean;
  story: URL;
  pagesFor: (api: Api) => Route[];
  role: Role;
  children: ReactNode;
  drafts: Record<string, DemoDraft> | undefined;
  saveDraft: (item: Entry, draft: DemoDraft) => void;
  customize: (item: Entry, setting: string) => void;
}): ReactNode {
  const [chat] = useState(demoChat);
  const draftApps = catalog.flatMap((item) => {
    const draft = drafts?.[item.id];
    return draft ? [{ item, draft }] : [];
  });
  const summaries = draftApps.map(({ item, draft }) =>
    appSummary(draftId(item), draft.title || item.title, {
      owner: MAYA.current ?? "maya@acme.com",
      description: draft.setting,
      draft: { published: false, updatedAt: APPS_NOW.toISOString(), changes: 1, version: 1 },
    }),
  );
  const storyApi = {
    ...api,
    listApps: async () => Promise.resolve([...summaries, ...SAMPLE_APPS]),
  };
  // Keep Storybook's iframe address on refresh, even for the shell's normal /apps links.
  const path = usePathname();
  const search = useSearch();
  useLayoutEffect(() => {
    if (path === story.pathname) {
      return;
    }
    const url = new URL(story);
    url.searchParams.set("demoPage", path);
    for (const [name, value] of new URLSearchParams(search)) {
      url.searchParams.set(name, value);
    }
    navigate(url.href, { replace: true });
  }, [path, search, story]);
  const frame = useRef<HTMLDivElement>(null);
  const [pages, mount] = useState<Element | null>(null);
  useLayoutEffect(() => {
    mount(frame.current?.querySelector('nav[aria-label="Pages"]') ?? null);
  }, []);
  const routes: Route[] = [
    ...draftApps.map(({ item, draft }): Route => ({
      path: draftPath(item),
      current: "apps",
      page: () => (
        <StartProvider value={chat.start}>
          <DraftEditor
            key={item.id + draft.setting}
            customize={(setting) => {
              customize(item, setting);
            }}
            item={item}
            draft={draft}
            discover={story.href}
            save={(next) => {
              saveDraft(item, next);
            }}
          />
        </StartProvider>
      ),
    })),
    ...pagesFor(storyApi),
  ];
  const demoPage = new URLSearchParams(search).get("demoPage");
  const shown = routes.find((route) => route.path === demoPage);
  const viewingApp = trading && !shown;
  const current = path === story.pathname && !shown && !viewingApp;
  routes.unshift({
    path: story.pathname,
    current: viewingApp ? "apps" : shown?.current,
    page:
      shown?.page ??
      ((): ReactNode => <StartProvider value={chat.start}>{children}</StartProvider>),
  });
  return (
    <div ref={frame} className="bg-background text-foreground">
      <Shell
        session={{
          ...MAYA,
          admin: role === "Admin",
          role: role === "Developer" ? "developer" : "editor",
        }}
        routes={routes}
        api={storyApi}
        chat={
          viewingApp ? { ...chat.api, available: async () => Promise.resolve(false) } : chat.api
        }
      />
      {pages &&
        createPortal(
          <Link
            href={story.href}
            title="Discover"
            aria-current={current ? "page" : undefined}
            className={cn(
              "relative flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring",
              current && "text-brand-strong hover:text-brand-strong",
            )}
          >
            <Compass className="size-4" />
            <span className="max-sm:sr-only">Discover</span>
            {current && (
              <Selection
                group="top-bar-current"
                className="inset-x-2.5 -bottom-3 h-0.5 rounded-full bg-brand"
              />
            )}
          </Link>,
          pages,
        )}
    </div>
  );
}
