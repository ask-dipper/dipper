// An app's page: its heading with its icon, name, and "⋯" menu, its filter bar, and its layout, drawn with
// the viewer's access. The root marks itself ready (data-ready) once every component has drawn
// and every select has its options, for headless exports. A link to an archived app shows who
// archived it, with Restore for editors. An editor sees the app's draft instead, with a Draft mark,
// Review, Done, and Publish in the heading (concept/edit-lifecycle.md#app-drafts). Edit and Done
// sit at the end of the heading's row, not with the filters.
import type { App, DraftView, LiveApp, SavedDeck } from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Api, AppApi } from "../../api.ts";
import { cubeDraftsKey, draftReads } from "../../drafts/draft-reads.ts";
import { Notice } from "../../components/notice.tsx";
import { reportDraftChanged, useWrites } from "../../data/change-signal.ts";
import { menuPins, usePins, type PinsApi } from "../../data/pins.ts";
import { PageHeading } from "../../drafts/heading.tsx";
import type { Opened } from "../../drafts/open.ts";
import {
  useDraft,
  type DraftCalls,
  type DraftEnd,
  type DraftOnPage,
} from "../../drafts/use-draft.ts";
import { useSaves } from "../../data/ahead.ts";
import { useAppAhead } from "../../data/app-edit.ts";
import { drawKey } from "../../layout/edit/draw-key.ts";
import { EditToggle, useEditMode } from "../../layout/edit/mode.tsx";
import { WorkbookPage, workbookDisplay } from "../../workbook/page.tsx";
import { DraftNote } from "../../custom-app/draft-data-note.tsx";
import { CustomAppPage } from "../../custom-app/custom-app-page.tsx";
import type { CommentsApi } from "../../slides/deck-comments.ts";
import { useLiveDeck, type LiveDeckApi } from "../../slides/live-deck.ts";
import { LiveSlidesPage } from "../../slides/live-slides-page.tsx";
import { navigate } from "../../navigation/router.tsx";
import { ArchivedRestore } from "../../states/archived.tsx";
import { usePageTitle } from "../../states/title.ts";
import type { Setting } from "../../states/opening.tsx";
import { AppHeading } from "./app-heading.tsx";
import { AnalysisPage } from "./analysis-page.tsx";
import { AppMenuProvider } from "../../app-menu/context.tsx";
import { AppView } from "../../app-view/app-view.tsx";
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
    | "runAnalysis"
    | "editWorkbook"
    | "refreshWorkbook"
  > &
  CommentsApi &
  LiveDeckApi &
  Partial<
    Pick<
      Api,
      | "getSlideBrand"
      | "saveSlideBrand"
      | "getSlideImage"
      | "addSlideImage"
      | "addSlideBrandFile"
      | "addSlideBrandFont"
      | "getSlideBrandFile"
    >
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

/** Shows what the menu changed. A deck that saves live has no draft: its page reads it again. */
function showChanged({ show }: DraftOnPage, changed: DraftView | SavedDeck): void {
  if ("live" in changed) {
    reportDraftChanged();
  } else {
    show(changed);
  }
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
  /** Takes the settings in a deck someone else changed. */
  readonly onSettings: (settings: MenuApp) => void;
}

/** A deck that saves live: its name and menu alone, since there is no draft to review or publish. */
function LiveDeckBody({
  app,
  title,
  editable,
  api,
  onSettings,
  ...page
}: Setting & {
  readonly app: LiveApp & { readonly slides: NonNullable<App["slides"]> };
  readonly title: string;
  readonly heading: ReactNode;
  readonly editable: boolean;
  readonly api: PageApi;
  readonly onSettings: (settings: MenuApp) => void;
}): ReactNode {
  const onApp = useCallback(
    (next: LiveApp) => {
      onSettings(menuOf(next));
    },
    [onSettings],
  );
  const live = useLiveDeck(api, app, onApp);
  return (
    <LiveSlidesPage
      {...page}
      title={title}
      app={live.app}
      draft={{ view: undefined, actions: live }}
      live={live}
      editable={editable}
      api={api}
    />
  );
}

/** A deck whose draft was open before decks saved live, until someone publishes or discards it. */
function SlidesBody({
  shown,
  title,
  heading,
  draft,
  editable,
  api,
  ...setting
}: Setting & {
  readonly shown: App & { readonly slides: NonNullable<App["slides"]> };
  readonly title: string;
  readonly heading: ReactNode;
  readonly draft: DraftOnPage;
  readonly editable: boolean;
  readonly api: PageApi;
}): ReactNode {
  const { view, actions } = draft;
  const { timezone } = setting;
  return (
    <>
      {/* With a draft, its heading says why a change failed. A first gesture has no draft yet. */}
      <Notice text={view === undefined ? actions.problem : undefined} />
      <LiveSlidesPage
        {...setting}
        title={title}
        heading={<PageHeading {...{ view, title, timezone, actions, heading }} />}
        app={shown}
        draft={draft}
        editable={editable}
        api={api}
      />
    </>
  );
}

function LiveSlidesBody({
  app,
  settings,
  heading,
  draftState,
  published,
  theme,
  weekStart,
  timezone,
  api,
  onSettings,
}: LiveBodyProps): ReactNode {
  const active = draftState.view?.app ?? published;
  const slides = active.slides ?? app.slides;
  if (draftState.view === undefined && app.slides !== undefined) {
    return (
      <LiveDeckBody
        app={{ ...app, slides: app.slides }}
        title={settings.title}
        heading={heading}
        theme={theme}
        weekStart={weekStart}
        timezone={timezone}
        editable={settings.can.edit}
        api={api}
        onSettings={onSettings}
      />
    );
  }
  return slides === undefined ? null : (
    <SlidesBody
      shown={{ ...active, slides }}
      title={settings.title}
      heading={heading}
      theme={theme}
      weekStart={weekStart}
      timezone={timezone}
      draft={draftState}
      editable={settings.can.edit}
      api={api}
    />
  );
}

function LiveStandardBody({
  app,
  settings,
  published,
  heading,
  draftState,
  api,
  page,
}: {
  readonly app: LiveApp;
  readonly settings: MenuApp;
  readonly published: App;
  readonly heading: ReactNode;
  readonly draftState: DraftOnPage;
  readonly api: PageApi;
  readonly page: Setting;
}): ReactNode {
  const shown = { title: settings.title, heading, draft: draftState, editor: app.can.edit, api };
  return published.analysis === true ? (
    <AnalysisPage id={app.id} app={published} {...shown} {...page} />
  ) : (
    <Drafted
      app={published}
      headingDescription={settings.description ?? null}
      {...shown}
      {...page}
    />
  );
}

function LivePageBody(props: LiveBodyProps): ReactNode {
  const {
    app,
    draft: start,
    settings,
    published,
    heading,
    draftState,
    api,
    reopen,
    // Without the draft the page opened with, which would replace draftState.
    ...page
  } = props;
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
        heading={heading}
        reopen={reopen}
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
        api={api}
      />
    );
  }
  if (app.slides) {
    return <LiveSlidesBody {...props} />;
  }
  return <LiveStandardBody {...{ app, settings, published, heading, draftState, api, page }} />;
}

/**
 * The app, with its icon, name, and menu in its heading. A change from the menu shows at once, and a pin
 * goes to the store search and Home read (data/pins.ts), so they show it too.
 */
function LivePage(props: LivePageProps): ReactNode {
  const { app, draft: start, api, reopen, ...page } = props;
  const [saved, setSettings] = useState<MenuApp>(() => menuOf(app));
  const { shown: settings, send } = useSaves(saved, setSettings);
  useSettingsFollowWrites(api, app.id, setSettings);
  const pins = usePins(api);
  const onEnd = useDraftEnd(reopen, true);
  const draftState = useDraft({
    api,
    app: app.id,
    start,
    // Only a draft from before decks saved live is a deck's.
    editor: app.can.edit && !app.workbook && (app.slides === undefined || start !== undefined),
    onEnd,
  });
  const pinned = menuPins(pins)?.apps.has(app.id);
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
      onSet={send}
      onChanged={setSettings}
      onPinned={pins.setPinned}
      onArchived={setSettings}
      onDraft={(changed) => {
        showChanged(draftState, changed);
      }}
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
        onSettings={setSettings}
      />
    </AppMenuProvider>
  );
}

interface UnpublishedBodyProps extends Setting {
  readonly id: string;
  readonly drawn: App | undefined;
  readonly title: string;
  readonly heading: ReactNode;
  readonly draft: DraftOnPage;
  readonly api: PageApi;
}

function UnpublishedBody(props: UnpublishedBodyProps): ReactNode {
  const { id, drawn, title, heading, draft, api, ...page } = props;
  if (drawn?.custom !== undefined) {
    return (
      <CustomAppPage
        app={drawn}
        title={title}
        heading={heading}
        timezone={page.timezone}
        draft={draft}
        api={api}
      />
    );
  }
  if (drawn?.slides !== undefined) {
    return (
      <SlidesBody
        {...page}
        shown={{ ...drawn, slides: drawn.slides }}
        title={title}
        heading={heading}
        draft={draft}
        editable
        api={api}
      />
    );
  }
  if (drawn?.analysis === true) {
    return (
      <AnalysisPage
        id={id}
        app={undefined}
        editor
        draft={draft}
        title={title}
        heading={heading}
        api={api}
        {...page}
      />
    );
  }
  return (
    <Drafted
      app={undefined}
      draft={draft}
      editor
      title={title}
      heading={heading}
      api={api}
      {...page}
    />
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
      <UnpublishedBody
        id={id}
        drawn={drawn}
        title={title}
        heading={heading}
        draft={draft}
        api={api}
        {...page}
      />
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
  const cubeDrafts = cubeDraftsKey(view);
  const draftApi = useMemo(() => draftReads(api, { cubeDrafts }), [api, cubeDrafts]);
  const changes = useMemo(
    () =>
      view === undefined || view.app === null
        ? {}
        : { changed: new Set(view.changed), code: view.code },
    [view],
  );
  const [editing, setEditing] = useEditMode(editor, view !== undefined);
  const drawn = view?.app ?? undefined;
  const saved = drawn ?? app;
  const { app: shown, edit } = useAppAhead(saved, actions.edit);
  const editProps = editing ? { edit } : {};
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
      toggle={toggle}
    />
  );
  return (
    <>
      {/* With a draft, its heading says why a change failed. A first gesture has no draft yet. */}
      <Notice text={view === undefined ? actions.problem : undefined} />
      <DraftNote view={view} />
      {shown === undefined ? (
        // A draft that can't be drawn, of an app that was never published: its heading alone.
        <div className="p-6">{head}</div>
      ) : (
        // One view, whether it draws the published app or its draft, so the first gesture keeps
        // the loaded data. A change to anything but the layout's arrangement draws afresh, so its
        // datasets run again. So does a change to the open Cube drafts the draft reads.
        <AppView
          key={`${drawKey(shown)}${cubeDrafts}`}
          app={shown}
          saved={saved}
          api={drawn === undefined ? api : draftApi}
          {...changes}
          {...editProps}
          heading={head}
          canEdit={editor}
          {...page}
        />
      )}
    </>
  );
}

/** Names the app in the browser tab. Only the web page does, not a view in a chat. */
function TabTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}
