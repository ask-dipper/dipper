import Type from "typebox";
import { App, AppId, strict } from "@dipper/contracts";
import { openApp, visibleApps } from "../apps/files.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { visibleMeta } from "../cube/request.ts";
import { memberTitles, widgetTitle } from "../home/widget-title.ts";
import { kept } from "../kept.ts";
import { NOTHING } from "../strict.ts";
import { foldDesk, sizeGuide } from "../home/grid.ts";
import { arrange } from "../home/arrange.ts";
import { STARTER, type Saved } from "../home/desk-store.ts";
import {
  currentHome,
  homeToEdit,
  saveHome,
  stale,
  startingHome,
  type CurrentHome,
} from "../home/initial.ts";
import {
  DESK_COLUMNS,
  DESK_ROWS,
  HomeDesktop,
  HomeEdit,
  HomeWidget,
  HomeVersions,
} from "../home/layout.ts";
import { rangeOf } from "../home/range.ts";
import { numbers, pinTimes, shortcuts } from "../home/references.ts";
import { audience, checkAddition, sharedLayout, visibleLayout } from "../home/visibility.ts";
import { availableFilters, homeBindings, widgetComponents } from "../home/widgets.ts";

const Version = Type.Integer({
  minimum: 0,
  description: "From home.layout.get. A later write invalidates it.",
});

async function desktop(context: Context, current: CurrentHome): Promise<HomeDesktop> {
  const { version, starterVersion, source, data } = current;
  const access = await audience(context, data.layout);
  const visible = visibleLayout(data.layout, access);
  const layout = { ...visible, filters: availableFilters(visible, access.apps) };
  const canSave = context.homeDesks !== undefined;
  const bindings = homeBindings(context, layout, access, rangeOf(data));
  return {
    layout,
    version,
    starterVersion,
    source,
    canSave,
    canSetStarter: canSave && context.person.admin,
    bindings,
  };
}

export const homeLayoutGet = defineCommand({
  name: "home.layout.get",
  description:
    "Reads your Home desktop, including visible shortcuts, folders, widgets and the app inputs they use. Positions start at zero on a 12-column, 6-row grid. Use version with home.layout.edit.",
  input: Type.Object(
    {
      columns: Type.Optional(
        Type.Integer({
          minimum: 3,
          maximum: 8,
          description: "Also preview this many columns in a narrow window.",
        }),
      ),
    },
    strict,
  ),
  output: HomeDesktop,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async ({ columns }, context) => {
    const result = await desktop(context, await currentHome(context));
    return {
      result:
        columns === undefined
          ? result
          : { ...result, narrow: foldDesk(result.layout.items, columns) },
    };
  },
});

/** The items already on Home that a change names. */
function named(change: HomeEdit): string[] {
  if (change.op === "place") {
    return change.items.map(({ id }) => id);
  }
  return [...("id" in change ? [change.id] : []), ...("into" in change ? [change.into] : [])];
}

async function edited(context: Context, data: Saved, changes: HomeEdit[]): Promise<Saved> {
  const access = await audience(context, data.layout, changes);
  let layout = data.layout;
  for (const change of changes) {
    if (change.op === "reset") {
      throw new CommandError("invalid_input", "Use reset on its own.");
    }
    checkAddition(access, change);
    const shown = visibleLayout(layout, access).items;
    const ids = new Set([...shown, ...shortcuts(shown)].map(({ id }) => id));
    if (named(change).some((id) => !ids.has(id))) {
      throw new CommandError("not_found", "Choose a visible item from home.layout.get.");
    }
    layout = arrange(layout, change);
  }
  if (!changes.some((change) => change.op === "filter" && change.id === undefined)) {
    layout = { ...layout, filters: availableFilters(layout, access.apps) };
  }
  const validate = changes.some(
    (change) => change.op === "filter" || (change.op === "add" && change.item.kind === "component"),
  );
  if (validate) {
    homeBindings(context, visibleLayout(layout, access), access, rangeOf(data), true);
  }
  const chosen =
    data.chosen ||
    JSON.stringify(numbers(data.layout.items)) !== JSON.stringify(numbers(layout.items));
  return { ...data, layout, chosen };
}

async function applyEdits(
  context: Context,
  current: CurrentHome,
  changes: HomeEdit[],
): Promise<HomeDesktop> {
  const reset = changes.length === 1 && changes[0]?.op === "reset";
  const data = reset
    ? await startingHome(context, current)
    : await edited(context, current.data, changes);
  await saveHome(context, current.version, data);
  return desktop(context, await currentHome(context));
}

export const homeLayoutEdit = defineCommand({
  name: "home.layout.edit",
  description: `Arranges your own Home: add, move, resize, file, rename or remove its widgets, shortcuts and folders, and change its Home notes, filters and wallpaper. Read home.layout.get first for the version and each item's id. Changes apply in order and save together, or not at all. Use place to put several items in exact spots. Positions count from zero on ${String(DESK_COLUMNS)} columns and ${String(DESK_ROWS)} rows. ${sizeGuide()} Use reset alone to start over from the team layout. Dates and number choices also use home.set. Returns Home as it is afterwards.`,
  guidance:
    "Do this for the person when they ask, rather than sending them to the browser. Send removes first, then adds, then one place op for everything that moves. On a version conflict, reread home.layout.get instead of replaying. Use pin.add for a single app or hub, home.widget.list for published components, and home.starter.set when an admin wants their layout as the team starter. Never copy conversation text or filter values into a shared starting layout.",
  input: Type.Object(
    {
      version: Version,
      starterVersion: Type.Optional(Version),
      changes: Type.Array(HomeEdit, { minItems: 1, maxItems: 100 }),
    },
    strict,
  ),
  output: HomeDesktop,
  effects: "write",
  role: "viewer",
  mcp: false,
  example: {
    version: 0,
    changes: [{ op: "add", item: { kind: "app", target: "weekly-sales", id: "sales" } }],
  },
  run: async ({ version, starterVersion, changes }, context) => {
    const current = await homeToEdit(context);
    if (
      current.version !== version ||
      (starterVersion !== undefined && current.starterVersion !== starterVersion)
    ) {
      stale();
    }
    return { result: await applyEdits(context, current, changes) };
  },
});

export const homeStarterSet = defineCommand({
  name: "home.starter.set",
  description:
    "Sets the team's starting Home to a copy of your visible arrangement and number choices. It applies to new people and Start over. It omits Home notes, conversation and link shortcuts, personal skills, windows and filter values. Only admins can change it. Read both versions with home.layout.get.",
  input: HomeVersions,
  output: HomeDesktop,
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: false,
  example: { version: 1, starterVersion: 0 },
  run: async ({ version, starterVersion }, context) => {
    const store = kept(context.homeDesks, "Home layouts are");
    const current = await currentHome(context);
    if (current.version !== version || current.starterVersion !== starterVersion) {
      stale();
    }
    const mine = current.data.layout;
    const layout = sharedLayout(mine, await audience(context, mine));
    const pins = pinTimes(layout.items, [], context.now().toISOString());
    if (!(await store.save(STARTER, starterVersion, { layout, pins, chosen: false }))) {
      stale();
    }
    return { result: await desktop(context, await currentHome(context)) };
  },
});

export const homeWidgetList = defineCommand({
  name: "home.widget.list",
  description:
    "Lists the published charts, tables, numbers and custom components available to add to your Home. It reads no data and doesn't count a visit to an app.",
  input: NOTHING,
  output: Type.Array(HomeWidget),
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => {
    const [apps, meta] = await Promise.all([
      visibleApps(context),
      visibleMeta(context).catch(ifRefused(undefined, "upstream")),
    ]);
    const titles = memberTitles(meta);
    return {
      result: apps.flatMap((app) =>
        widgetComponents(app).map((each) => ({
          app: app.id,
          appTitle: app.title,
          component: each.id,
          title: widgetTitle(app, each, titles),
          kind: each.type,
        })),
      ),
    };
  },
});

export const homeWidgetGet = defineCommand({
  name: "home.widget.get",
  description:
    "Reads the published app behind one Home component without counting it as a recently opened app. Use its datasets with dataset.run and the input values from home.layout.get.",
  input: Type.Object({ app: AppId, component: Type.String() }, strict),
  output: App,
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  example: { app: "weekly-sales", component: "orders" },
  run: async ({ app: id, component }, context) => {
    const app = await openApp(context, id);
    if (!widgetComponents(app).some((each) => each.id === component)) {
      throw new CommandError("not_found", "This app no longer has that widget.");
    }
    return { result: app };
  },
});
