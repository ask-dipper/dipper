// An app's page: its heading with its icon, name, and "⋯" menu, its filter bar, and its layout, drawn with
// the viewer's access. The root marks itself ready (data-ready) once every component has drawn
// and every select has its options, for headless exports. A link to an archived app shows who
// archived it, with Restore for editors. An editor sees the app's draft instead, with a Draft mark,
// Review, Done, and Publish in the heading (concept/edit-lifecycle.md#app-drafts). Edit and Done
// sit at the end of the heading's row, not with the filters.
import type { App, DraftView, LiveApp } from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { Api, AppApi } from "../../api.ts";
import { draftReads } from "../../drafts/draft-reads.ts";
import { Notice } from "../../components/notice.tsx";
import { useWrites } from "../../data/change-signal.ts";
import { pinIds, usePins, type PinsApi } from "../../data/pins.ts";
import { DraftHeading } from "../../drafts/heading.tsx";
import type { Opened } from "../../drafts/open.ts";
import {
  useDraft,
  type DraftCalls,
  type DraftEnd,
  type DraftOnPage,
} from "../../drafts/use-draft.ts";
import { drawKey } from "../../layout/edit/draw-key.ts";
import { EditToggle, useEditMode } from "../../layout/edit/mode.tsx";
import { WorkbookPage, workbookDisplay } from "../../workbook/page.tsx";
import { CustomAppPage } from "../../custom-app/custom-app-page.tsx";
import { navigate } from "../../navigation/router.tsx";
import { ArchivedRestore } from "../../states/archived.tsx";
import { usePageTitle } from "../../states/title.ts";
import type { Setting } from "../../states/opening.tsx";
import { AppHeading } from "./app-heading.tsx";
import { AppMenuProvider } from "../../app-menu/context.tsx";
import { AppView } from "../../app-view/app-view.tsx";
import { SketchStatus } from "../../app-view/sketch-status.tsx";
import { AppMenuItems } from "../../app-menu/items.tsx";
import { menuOf, type MenuApi, type MenuApp } from "../../app-menu/types.ts";
import type { SandboxApi } from "../../custom-app/sandbox-frame.tsx";

/** The commands the page reads and changes an app with. Tests pass their own. */
export type PageApi = AppApi &
  MenuApi &
  PinsApi &
  DraftCalls &
  SandboxApi &
  Pick<
    Api,
    | "getApp"
    | "getCustomApp"
    | "listApps"
    | "theme"
    | "calendar"
    | "editWorkbook"
    | "refreshWorkbook"
  >;

/** Opens the app again, as after a restore or a publish, with a line to show in a toast. */
export type Reopen = (said?: Said) => void;

/** What a toast says, and how long it stays when that isn't the usual time. */
interface Said {
  readonly text: string;
  readonly ms?: number;
}

/** How long a publish's warning stays: longer than a toast does, since it takes reading. */
const WARNING_MS = 8000;

interface OpenedAppProps {
  readonly id: string;
  readonly opened: Opened;
  readonly api: PageApi;
  readonly reopen: Reopen;
  readonly setting: Setting;
}

export function OpenedApp({ id, opened, api, reopen, setting }: OpenedAppProps): ReactNode {
  const { app, draft } = opened;
  const page = { ...setting, api, reopen };
  if (app === undefined) {
    return <UnpublishedPage id={id} draft={draft} {...page} />;
  }
  return "layout" in app ? (
    <LivePage app={app} draft={draft} {...page} />
  ) : (
    <ArchivedRestore
      clock={{ now: new Date(), timezone: setting.timezone }}
      item={app}
      restore={api.restoreApp}
      reopen={reopen}
    />
  );
}

interface DraftPageProps extends Setting {
  /** The draft the page opened with. */
  readonly draft: DraftView | undefined;
  readonly api: PageApi;
  readonly reopen: Reopen;
}

interface LivePageProps extends DraftPageProps {
  readonly app: LiveApp;
}

/**
 * What the page does once its draft ends. A publish or someone else's change opens the app
 * afresh. Discarding the draft of an app that was never published leaves nothing to show.
 */
function useDraftEnd(reopen: Reopen, published: boolean): (end: DraftEnd) => void {
  return useCallback(
    (end) => {
      if (end.how === "published") {
        reopen(
          end.warning === undefined
            ? { text: "Published." }
            : { text: `Published. ${end.warning}`, ms: WARNING_MS },
        );
      } else if (end.how === "discarded" && !published) {
        navigate("/apps");
      } else {
        reopen();
      }
    },
    [reopen, published],
  );
}

/**
 * Takes the app's title, icon, and other settings again after the agent changes something, such as
 * renaming it. They come from app.list, since app.get counts as the person opening the app.
 */
function useSettingsFollowWrites(
  api: Pick<Api, "listApps">,
  id: string,
  set: (settings: MenuApp) => void,
): void {
  const writes = useWrites();
  const seen = useRef(writes);
  useEffect(() => {
    if (writes === seen.current) {
      return undefined;
    }
    seen.current = writes;
    let live = true;
    api.listApps().then(
      (apps) => {
        const listed = apps.find((app) => app.id === id);
        if (live && listed !== undefined) {
          set(menuOf(listed));
        }
      },
      // The settings shown stay as they were, as before the change.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, id, set, writes]);
}

function useDefinition(app: LiveApp) {
  // The app's definition alone, as a draft holds it, so the page draws both as the same app.
  return useMemo(() => {
    const { can: _can, draft: _draft, ...definition } = app;
    return definition;
  }, [app]);
}

interface LiveBodyProps extends LivePageProps {
  readonly settings: MenuApp;
  readonly published: App;
  readonly heading: ReactNode;
  readonly draftState: DraftOnPage;
}

function LivePageBody({
  app,
  draft: start,
  settings,
  published,
  heading,
  draftState,
  api,
  reopen,
  ...page
}: LiveBodyProps): ReactNode {
  if (app.workbook) {
    return (
      <WorkbookPage
        timezone={page.timezone}
        app={app.id}
        title={settings.title}
        api={api}
        {...workbookDisplay(app.workbook, app.outputs, start)}
        latest={settings.workbookRevision ?? app.workbook.revision}
        editable={settings.can.edit}
        {...{ heading, reopen }}
      />
    );
  }
  if (app.custom) {
    return (
      <CustomAppPage
        app={published}
        title={settings.title}
        heading={heading}
        timezone={page.timezone}
        draft={draftState}
        editor={app.can.edit}
        api={api}
      />
    );
  }
  return (
    <Drafted
      app={published}
      heading={heading}
      headingDescription={settings.description ?? null}
      draft={draftState}
      editor={app.can.edit}
      title={settings.title}
      api={api}
      {...page}
    />
  );
}

/**
 * The app, with its icon, name, and menu in its heading. A change from the menu shows at once, and a pin
 * goes to the store search and Home read (data/pins.ts), so they show it too.
 */
function LivePage(props: LivePageProps): ReactNode {
  const { app, draft: start, api, reopen, ...page } = props;
  const [settings, setSettings] = useState<MenuApp>(() => menuOf(app));
  useSettingsFollowWrites(api, app.id, setSettings);
  const pins = usePins(api);
  const onEnd = useDraftEnd(reopen, true);
  const draftState = useDraft({
    api,
    app: app.id,
    start,
    editor: app.can.edit && !app.workbook,
    onEnd,
  });
  const pinned = pinIds(pins).pinned.includes(app.id);
  const published = useDefinition(app);
  if (settings.archived !== undefined) {
    return (
      <ArchivedRestore
        clock={{ now: new Date(), timezone: page.timezone }}
        item={{ ...settings, archived: settings.archived }}
        restore={api.restoreApp}
        reopen={reopen}
      />
    );
  }
  const menu = (
    <AppMenuItems
      app={settings}
      pinned={pinned}
      current
      onChanged={setSettings}
      onPinned={pins.setPinned}
      onArchived={setSettings}
      onDraft={draftState.show}
    />
  );
  const heading = <AppHeading title={settings.title} look={settings} menu={menu} />;
  return (
    <AppMenuProvider api={api}>
      <TabTitle title={settings.title} />
      <LivePageBody
        {...props}
        settings={settings}
        published={published}
        heading={heading}
        draftState={draftState}
      />
    </AppMenuProvider>
  );
}

/** An app that was never published: its draft alone, for the editors who can see it. */
function UnpublishedPage(props: DraftPageProps & { readonly id: string }): ReactNode {
  const { id, draft: start, api, reopen, ...page } = props;
  const onEnd = useDraftEnd(reopen, false);
  const draft = useDraft({ api, app: id, start, editor: true, onEnd });
  const drawn = draft.view?.app ?? undefined;
  const title = drawn?.title ?? id;
  const heading = <AppHeading title={title} look={drawn ?? {}} />;
  return (
    <>
      <TabTitle title={title} />
      {drawn?.custom !== undefined ? (
        <CustomAppPage
          app={drawn}
          title={title}
          heading={heading}
          timezone={page.timezone}
          draft={draft}
          editor
          api={api}
        />
      ) : (
        <Drafted
          app={undefined}
          draft={draft}
          editor
          title={title}
          heading={heading}
          api={api}
          {...page}
        />
      )}
    </>
  );
}

interface DraftedProps extends Omit<DraftPageProps, "draft" | "reopen" | "api"> {
  /** The published app, or undefined for one that was never published. */
  readonly app: App | undefined;
  readonly draft: DraftOnPage;
  /** Whether the person can edit the app, and so drag and resize its layout. */
  readonly editor: boolean;
  readonly title: string;
  /** The app's heading, with its icon, name, and menu. */
  readonly heading: ReactNode;
  readonly headingDescription?: string | null | undefined;
  readonly api: AppApi;
}

/**
 * The app with its draft in its heading. With a draft that checks, the page draws the draft and
 * marks what it changed. Otherwise it draws the published app, or the heading alone for one that
 * was never published. An editor who turns editing on (mode.tsx) drags and resizes either one,
 * which changes the draft.
 */
function Drafted({ app, draft, editor, title, heading, api, ...page }: DraftedProps): ReactNode {
  const { view, actions } = draft;
  const draftApi = useMemo(() => draftReads(api), [api]);
  const changed = useMemo(
    () => (view === undefined || view.app === null ? undefined : new Set(view.changed)),
    [view],
  );
  const [editing, setEditing] = useEditMode(editor, view !== undefined);
  const editProps = editing ? { edit: actions.edit, editBatch: actions.editBatch } : {};
  const drawn = view?.app ?? undefined;
  const shown = drawn ?? app;
  // A component that fills the page has nothing to drag, but takes hand edits. Beside a draft's
  // Publish, Done is drawn quietly, so the page has one filled button.
  const toggle = (
    <EditToggle
      show={editor && shown !== undefined}
      on={editing}
      onChange={setEditing}
      quiet={view !== undefined}
    />
  );
  const head = (
    <PageHeading
      view={view}
      title={title}
      timezone={page.timezone}
      actions={actions}
      heading={heading}
      // The sketch's label reads the drawn app, so only a page that draws one has it.
      status={shown === undefined ? null : <SketchStatus edit={editProps.edit} />}
      toggle={toggle}
    />
  );
  return (
    <>
      {/* With a draft, its heading says why a change failed. A first gesture has no draft yet. */}
      <Notice text={view === undefined ? actions.problem : undefined} />
      {shown === undefined ? (
        // A draft that can't be drawn, of an app that was never published: its heading alone.
        <div className="p-6">{head}</div>
      ) : (
        // One view, whether it draws the published app or its draft, so the first gesture keeps
        // the loaded data. A change to anything but the layout's arrangement draws afresh, so its
        // datasets run again.
        <AppView
          key={drawKey(shown)}
          app={shown}
          api={drawn === undefined ? api : draftApi}
          changed={changed}
          {...editProps}
          heading={head}
          canEdit={editor}
          {...page}
        />
      )}
    </>
  );
}

type PageHeadingProps = Omit<ComponentProps<typeof DraftHeading>, "view"> & {
  readonly view: DraftView | undefined;
};

/** The draft's heading, or the plain heading row while the app has no draft. */
function PageHeading({ view, ...props }: PageHeadingProps): ReactNode {
  return view === undefined ? (
    <HeadingRow heading={props.heading} status={props.status} end={props.toggle} />
  ) : (
    <DraftHeading view={view} {...props} />
  );
}

interface HeadingRowProps {
  readonly heading: ReactNode;
  readonly status: ReactNode;
  readonly end: ReactNode;
}

/** The heading of an app with no draft: its name and a sketch's label, and Edit at the end. */
function HeadingRow({ heading, status, end }: HeadingRowProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-3">
        {heading}
        {status}
      </div>
      <div data-export-hidden className="flex items-center empty:hidden">
        {end}
      </div>
    </div>
  );
}

/** Names the app in the browser tab. Only the web page does, not a view in a chat. */
function TabTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}
