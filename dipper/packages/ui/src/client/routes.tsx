// The app's pages, by address. To add a page, add a route here: its path, whose ":name" parts
// reach the page as params, and `current` if a top bar link should light up for it.
//
// Home loads with the shell. Apps and hubs start their reads and load their views together.
// Other pages load when the person opens them. browser/page-start.ts fetches the first page's code
// and reads sooner: list a new page's there too.
import { pathOf } from "@dipper/core/browser";
import { useEffect, type ComponentType, type ReactElement, type ReactNode } from "react";
import { Dipping } from "./states/dipping.tsx";
import { onDemand } from "./states/on-demand.ts";
import { api as dipperApi, type Api, type Session } from "./api.ts";
import { DEVICE_PATH, isConnectPath } from "./browser/session.ts";
import {
  canBrowseData,
  isDeveloper,
  makesAnalyses,
  makesApps,
  readsWarehouse,
} from "./data/person.ts";
import { cubeDraftKinds } from "./drafts/cube-kinds.ts";
import type { ChatApi } from "./chat/chat-api.ts";
import { LayersKnown } from "./pages/data/layers.tsx";
import { AppPage } from "./pages/app/app-page.tsx";
import { HubPage } from "./pages/hub/hub-page.tsx";
import { HomePage } from "./pages/home/home.tsx";
import { ConsentPage, ResumeConnectPage } from "./pages/auth/consent.tsx";
import { DevicePage } from "./pages/auth/device.tsx";
import { McpReturnPage } from "./pages/auth/mcp-return.tsx";
import { SignInPage } from "./pages/auth/sign-in.tsx";
import { navigate, type Route } from "./navigation/router.tsx";

function pageView<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  return onDemand(load, () => <Dipping />);
}

const { View: AnswerPage } = pageView(
  async () => (await import("./chat/answer-page.tsx")).AnswerPage,
);
const { View: InboxPage } = pageView(
  async () => (await import("./pages/inbox/inbox.tsx")).InboxPage,
);
const { View: RoutinePage } = pageView(
  async () => (await import("./pages/routines/routine-page.tsx")).RoutinePage,
);
const { View: RoutinesPage } = pageView(
  async () => (await import("./pages/routines/routines.tsx")).RoutinesPage,
);
const { View: AppsWithMenus } = pageView(
  async () => (await import("./pages/apps/apps-with-menus.tsx")).AppsWithMenus,
);
const { View: DataHealthPage } = pageView(
  async () => (await import("./pages/data-health/data-health.tsx")).DataHealthPage,
);
const { View: AcmeDataHealthPage } = pageView(
  async () => (await import("./pages/data-health/acme-data-health.tsx")).AcmeDataHealthPage,
);
const { View: ModelsPage } = pageView(
  async () => (await import("./pages/data/data-models.tsx")).ModelsPage,
);
const { View: RawPage } = pageView(async () => (await import("./pages/data/data-raw.tsx")).RawPage);
const { View: DataPage } = pageView(async () => (await import("./pages/data/data.tsx")).DataPage);
const { View: HelpPage } = pageView(async () => (await import("./pages/help/help.tsx")).HelpPage);
const { View: KnowledgePage } = pageView(
  async () => (await import("./pages/knowledge/knowledge.tsx")).KnowledgePage,
);
const { View: MetricsPage } = pageView(
  async () => (await import("./pages/metrics/metrics.tsx")).MetricsPage,
);
const { View: NewAppPage } = pageView(
  async () => (await import("./pages/new-app/new-app.tsx")).NewAppPage,
);
const { View: TemplatePage } = pageView(
  async () => (await import("./pages/new-app/template-page.tsx")).TemplatePage,
);
const { View: SettingsPage } = pageView(
  async () => (await import("./pages/settings/settings.tsx")).SettingsPage,
);

const { View: ConnectToolPage } = pageView(
  async () => (await import("./pages/connect/connect.tsx")).ConnectToolPage,
);

const page = (path: string, draw: Route["page"], current?: Route["current"]): Route => ({
  path,
  page: draw,
  current,
});

/** Sends an old address to where its page lives now, in place of it in the history. */
function Redirect({ to }: { readonly to: string }): ReactNode {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return null;
}

/**
 * A developer's Data page, inside the layers row's reading of the models. Each Data address draws
 * the same one first, so React keeps it, and what it read, as the person moves between layers.
 */
const layered =
  (draw: Route["page"]): Route["page"] =>
  (params) => <LayersKnown api={dipperApi}>{draw(params)}</LayersKnown>;

/**
 * The Data page's addresses. For anyone who can't browse data they are pages that aren't there,
 * and so are the models', staging tables', and raw tables' for anyone who can't read the warehouse. Those come
 * first, so /data/models, /data/staging, and /data/raw open them and not a cube of that name.
 */
function dataRoutes(session: Session): Route[] {
  if (!canBrowseData(session)) {
    return [];
  }
  const layers = readsWarehouse(session);
  const builds = isDeveloper(session);
  const cubes = {
    viewer: session.current ?? "",
    changesIcons: builds,
    layers,
    drafts: cubeDraftKinds(session),
  };
  const routes = [
    ...(layers
      ? [
          page("/data/models", () => <ModelsPage builds={builds} />),
          page("/data/models/:model", ({ model }) => <ModelsPage model={model} builds={builds} />),
          page("/data/staging", () => <ModelsPage layer="staging" builds={builds} />),
          page("/data/staging/:model", ({ model }) => (
            <ModelsPage layer="staging" model={model} builds={builds} />
          )),
          page("/data/raw", () => <RawPage />),
          page("/data/raw/:load", ({ load }) => <RawPage load={load} />),
          page("/data/raw/:load/:table", ({ load, table }) => (
            <RawPage load={load} table={table} />
          )),
        ]
      : []),
    page("/data", () => <DataPage {...cubes} />),
    page("/data/:cube", ({ cube }) => <DataPage cube={cube} {...cubes} />),
  ];
  return layers ? routes.map((route) => ({ ...route, page: layered(route.page) })) : routes;
}

/** Where a provider sends someone back after they sign in to an MCP server the chat uses. */
const MCP_RETURN = "/connect/mcp";

/** Why signing in to Dipper failed. On the way back from an MCP server, the error is that one's. */
const signInError = (pathname: string): string | null =>
  pathname === MCP_RETURN ? null : new URL(window.location.href).searchParams.get("error");

/** Whoever signed in here, whom the session doesn't name while someone else is picked. */
const signedInAs = ({ picked, current }: Session): string | undefined =>
  picked ? undefined : (current ?? undefined);

/** The page that must open before the shell, if any. */
export function authPage(api: Api, session: Session, pathname: string): ReactElement | undefined {
  // An app acts as whoever signed in, never as the person the picker shows.
  const connecting = isConnectPath(pathname);
  if (connecting ? !session.signedIn : session.current === null && session.methods.length > 0) {
    return <SignInPage api={api} methods={session.methods} error={signInError(pathname)} />;
  }
  if (pathname === MCP_RETURN) {
    return <McpReturnPage api={api} />;
  }
  if (pathname === DEVICE_PATH) {
    return <DevicePage api={api} email={signedInAs(session)} />;
  }
  if (connecting) {
    const canUseDeveloper = session.role === "developer" || session.support === true;
    return pathname === "/connect" ? (
      <ResumeConnectPage api={api} />
    ) : (
      <ConsentPage api={api} canUseDeveloper={canUseDeveloper} />
    );
  }
  return undefined;
}

export function phoneInboxPage(session: Session, itemId?: string): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col [&>main]:h-full [&>main]:flex-1">
      <InboxPage me={session.current ?? ""} open={itemId} />
    </div>
  );
}

export function appRoutes(
  session: Session,
  chat?: Pick<ChatApi, "bundleShared" | "getAnswer" | "look">,
): Route[] {
  return [
    page("/inbox", () => <InboxPage me={session.current ?? ""} />, "inbox"),
    page("/inbox/:id", ({ id }) => <InboxPage me={session.current ?? ""} open={id} />, "inbox"),
    page("/", () => <HomePage />, "home"),
    page("/apps", () => <AppsWithMenus />, "apps"),
    ...(makesApps(session)
      ? [
          page("/new", () => <NewAppPage makesAnalyses={makesAnalyses(session)} />, "apps"),
          page("/new/:template", ({ template = "" }) => <TemplatePage id={template} />, "apps"),
        ]
      : []),
    page("/apps/:id", ({ id = "" }) => <AppPage id={id} />),
    page("/hubs/:hub", ({ hub = "" }) => <HubPage hub={hub} />),
    page("/hubs/:hub/:app", ({ hub = "", app }) => <HubPage hub={hub} app={app} />),
    ...dataRoutes(session),
    page("/metrics", () => <MetricsPage />),
    page("/data-health", () =>
      session.sampleDataHealth === true ? (
        <AcmeDataHealthPage />
      ) : (
        <DataHealthPage runsLoads={isDeveloper(session)} />
      ),
    ),
    page("/routines", () => <RoutinesPage />),
    page("/knowledge", () => <KnowledgePage session={session} />),
    page("/help", () => <HelpPage session={session} />),
    page("/routines/:id", ({ id = "" }) => <RoutinePage id={id} me={session.current} />),
    // One answer from a conversation, which the server opens to draw the answer's PNG.
    ...(chat === undefined
      ? []
      : [
          page("/chat/:conversation/answers/:callId", ({ conversation = "", callId = "" }) => (
            <AnswerPage api={chat} conversation={conversation} callId={callId} />
          )),
        ]),
    page("/settings", () => <SettingsPage session={session} />),
    page("/settings/api/connect/:source", ({ source = "" }) => (
      <ConnectToolPage key={source} source={source} session={session} />
    )),
    page("/settings/:section", ({ section }) => (
      <SettingsPage section={section} session={session} />
    )),
    // Personal preferences were removed. Their old address opens the page they were on.
    page("/knowledge/you", () => <Redirect to="/knowledge" />),
    // Alerts are routines now. Links in messages sent before still work.
    page("/alerts", () => <Redirect to="/routines" />),
    page("/alerts/:id", ({ id = "" }) => (
      <Redirect to={pathOf({ page: "routines", routine: id })} />
    )),
    // Tokens moved under Settings. Its old addresses still work.
    page("/tokens", () => <Redirect to="/settings/tokens" />),
    page("/tokens/all", () => <Redirect to="/settings/all-tokens" />),
  ];
}
