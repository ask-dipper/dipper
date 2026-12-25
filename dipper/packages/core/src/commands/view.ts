// view.open (concept/commands.md): takes a person to a page. It changes nothing on the server, only
// checks the person can see the page and returns its address. The chat client goes there, and the
// CLI and the external MCP give the link.
import Type, { type Static } from "typebox";
import { openApp } from "../apps/files.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { AppId } from "@dipper/contracts";
import { inputsToSearch } from "../apps/url.ts";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { findHub } from "../hubs/files.ts";
import { HubId } from "../hubs/schema.ts";
import { pathOf, TOP_PAGES, topPage, type TopPageId, ViewOpened, ViewSet } from "../web/view.ts";

type ViewPage = "app" | "hub" | TopPageId;

const PAGE_NAMES: ViewPage[] = ["app", "hub", ...TOP_PAGES.map(({ id }) => id)];

const ViewOpen = Type.Object(
  {
    page: Type.Enum(PAGE_NAMES, {
      description:
        "app opens one app, hub a hub on one of its apps' tabs, apps the Apps page, metrics the Metrics page, inbox your reports, alerts and approvals, home Home, settings Settings, data-health the Data health page, which shows the state of the data and its loads, alerts the Alerts page, which lists the person's alerts, and help the Help page, with their next steps, what's new, the docs, and their own AI use.",
    }),
    app: Type.Optional(AppId),
    hub: Type.Optional(HubId),
    inputs: Type.Optional(InputValues),
    filters: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description:
          "On a hub's page, values by filter name, written as an input's values are. They stay as the person moves between tabs. Null clears a filter.",
      }),
    ),
    search: Type.Optional(
      Type.String({ description: "Words the Apps page searches for, such as margin." }),
    ),
    metric: Type.Optional(
      Type.String({ description: "A metric's name, such as sales.net_revenue, shown in full." }),
    ),
  },
  { additionalProperties: false },
);

type Input = Static<typeof ViewOpen>;
type Opened = Static<typeof ViewOpened>;

/** The details each page takes. */
const DETAILS: Readonly<Partial<Record<ViewPage, readonly string[]>>> = {
  app: ["app", "inputs"],
  hub: ["hub", "app", "filters"],
  apps: ["search"],
  metrics: ["metric"],
};

function checkDetails(input: Input): void {
  const allowed = DETAILS[input.page] ?? [];
  const stray = Object.keys(input).filter((key) => key !== "page" && !allowed.includes(key));
  if (stray.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The ${input.page} page takes no ${stray.join(" or ")}. It takes ${allowed.join(", ") || "nothing else"}.`,
    );
  }
}

async function appPage(input: Input, context: Context): Promise<Opened> {
  if (input.app === undefined) {
    throw new CommandError("invalid_input", "Name the app to open.");
  }
  const app = await openApp(context, input.app);
  const inputs = input.inputs ?? {};
  inputValues(app, inputs, context.weekStart);
  const path = pathOf({ page: "app", app: app.id, search: inputsToSearch(app, inputs) });
  return { title: app.title, path, app: app.id, inputs };
}

async function hubPage(input: Input, context: Context): Promise<Opened> {
  if (input.hub === undefined) {
    throw new CommandError("invalid_input", "Name the hub to open.");
  }
  const { hub, tabs } = await findHub(context, input.hub);
  const tab = input.app === undefined ? tabs[0] : tabs.find(({ app }) => app === input.app);
  if (input.app !== undefined && tab === undefined) {
    throw new CommandError("not_found", `The hub ${hub.id} has no app ${input.app}.`);
  }
  const filters = input.filters ?? {};
  const named = { id: hub.id, inputs: hub.filters ?? {} };
  const unknown = Object.keys(filters).filter((name) => !Object.hasOwn(named.inputs, name));
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The hub ${hub.id} has no filter named ${unknown.join(", ")}.`,
    );
  }
  inputValues(named, filters, context.weekStart);
  const search = inputsToSearch(named, filters);
  const to = { page: "hub", hub: hub.id, search } as const;
  return {
    title: hub.title,
    path: pathOf(tab === undefined ? to : { ...to, app: tab.app }),
    hub: hub.id,
    ...(tab === undefined ? {} : { app: tab.app }),
    inputs: filters,
  };
}

async function metricsPage(metric: string | undefined, context: Context): Promise<Opened> {
  if (metric === undefined) {
    const page = topPage("metrics");
    return { title: page.title, path: page.path };
  }
  const meta = await visibleMeta(context);
  const found = meta.cubes
    .flatMap((cube) => cube.measures)
    .find((measure) => measure.name === metric);
  if (found === undefined) {
    throw new CommandError("not_found", `There is no metric ${metric}.`);
  }
  return { title: titleOf(found), path: pathOf({ page: "metrics", metric }) };
}

function appsPage(search: string | undefined): Opened {
  const title =
    search === undefined || search === "" ? topPage("apps").title : `Apps matching "${search}"`;
  return {
    title,
    path: pathOf(search === undefined ? { page: "apps" } : { page: "apps", search }),
  };
}

async function opened(input: Input, context: Context): Promise<Opened> {
  if (input.page === "app") {
    return appPage(input, context);
  }
  if (input.page === "hub") {
    return hubPage(input, context);
  }
  if (input.page === "metrics") {
    return metricsPage(input.metric, context);
  }
  if (input.page === "apps") {
    return appsPage(input.search);
  }
  const found = topPage(input.page);
  return { title: found.title, path: found.path };
}

export const viewOpen = defineCommand({
  name: "view.open",
  description:
    'Takes the person to a page in the web app: an app with input values, a hub on one of its tabs with filter values, the Apps page with a search, a metric on the Metrics page, Home, or Settings. Use it for "show me last quarter" on the open app, and to open an app or page that answers the question. It changes nothing for anyone else and never makes a draft. In the chat the page opens at once and Back undoes it; opening the app already open sets only the inputs given and keeps the rest. Elsewhere it returns the link.',
  guidance:
    "Use it when the person asks to change what the page shows, such as its dates or a filter, or to go to an app or page. It changes no app: edits go through app.edit.",
  input: ViewOpen,
  output: ViewOpened,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (input, context) => {
    checkDetails(input);
    const result = await opened(input, context);
    const { pagesUrl } = context;
    return { result: pagesUrl === undefined ? result : { ...result, url: pagesUrl + result.path } };
  },
});

export const viewSet = defineCommand({
  name: "view.set",
  description:
    "Changes how the web app looks in the browser the person is chatting from: mode switches between light mode, dark mode, and system, which follows the computer's setting, and accent changes the accent color the bird, focus rings, and small marks use. A choice left out stays as it is. It changes nothing for anyone else, and the browser remembers it, as when the person picks it in the avatar menu or under Appearance in Settings. Outside the chat it only answers with what it chose, since there is no page to change.",
  input: Type.Object({ ...ViewSet.properties }, { additionalProperties: false, minProperties: 1 }),
  output: ViewSet,
  effects: "read",
  role: "viewer",
  mcp: false,
  example: { mode: "dark", accent: "ocean" },
  run: async (input) => Promise.resolve({ result: input }),
});
