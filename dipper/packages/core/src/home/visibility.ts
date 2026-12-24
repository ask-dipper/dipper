import type { App } from "@dipper/contracts";
import { visibleApps } from "../apps/files.ts";
import type { Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { visibleHubs } from "../hubs/files.ts";
import { metricDescriptions } from "../metrics/list.ts";
import { canBeOnHome } from "../metrics/result.ts";
import { skillsFor } from "../skills/repo.ts";
import { homeTileAt } from "./grid.ts";
import type { HomeEdit, HomeLayout, HomeShortcut, HomeTile, HomeWindow } from "./layout.ts";
import { metricRefs, shortcuts } from "./references.ts";
import { memberTitles } from "./widget-title.ts";
import { widgetComponents } from "./widgets.ts";

interface Audience {
  readonly apps: Map<string, App>;
  readonly titles: ReadonlyMap<string, string>;
  readonly hubs: Set<string>;
  readonly metrics: Set<string>;
  readonly numbers: Set<string>;
  readonly catalogUnavailable: boolean;
  readonly chats: Set<string>;
  readonly skills: Set<string>;
  readonly personal: Set<string>;
}

function safeLink(text: string): boolean {
  if (!URL.canParse(text)) {
    return false;
  }
  const url = new URL(text);
  return url.protocol === "https:" && url.username === "" && url.password === "";
}

function available(access: Audience, item: HomeShortcut | HomeWindow): boolean {
  switch (item.kind) {
    case "app":
      return access.apps.has(item.target);
    case "hub":
      return access.hubs.has(item.target);
    case "metric":
      return access.metrics.has(item.target);
    case "skill":
      return access.skills.has(item.target);
    case "chat":
      return access.chats.has(item.target);
    case "link":
      return safeLink(item.target);
  }
}

function canShow(access: Audience, item: HomeTile): boolean {
  if ("target" in item) {
    return available(access, item);
  }
  if (item.kind === "number") {
    return access.numbers.has(item.metric);
  }
  if (item.kind === "component") {
    return access.apps.has(item.app);
  }
  return true;
}

/** Return only the caller's own, visible references, including inside folders and saved windows. */
export function visibleLayout(layout: HomeLayout, access: Audience): HomeLayout {
  const items = layout.items
    .filter((item) => canShow(access, item))
    .map((item) =>
      item.kind === "folder"
        ? { ...item, inside: item.inside.filter((icon) => available(access, icon)) }
        : item,
    );
  return { ...layout, items, windows: layout.windows.filter((box) => available(access, box)) };
}

async function metricAccess(context: Context, items: HomeTile[]) {
  const names = metricRefs(items);
  const meta =
    names.length === 0 && !items.some((each) => each.kind === "component")
      ? undefined
      : await visibleMeta(context).catch(ifRefused(undefined, "upstream"));
  const metrics = meta === undefined ? [] : metricDescriptions(meta, names);
  return {
    titles: memberTitles(meta),
    catalogUnavailable: names.length > 0 && meta === undefined,
    metrics: new Set(metrics.filter((item) => item.unlisted !== true).map(({ name }) => name)),
    numbers: new Set(metrics.filter(canBeOnHome).map(({ name }) => name)),
  };
}

/** Resolve only the kinds the desk references. Don't load a conversation or query a dataset. */
export async function audience(
  context: Context,
  layout: HomeLayout,
  changes: HomeEdit[] = [],
): Promise<Audience> {
  const items = [
    ...layout.items,
    ...changes.flatMap((edit) => (edit.op === "add" ? [homeTileAt(edit.item)] : [])),
  ];
  const icons = shortcuts(items);
  const targets = [
    ...icons,
    ...layout.windows,
    ...changes.flatMap((edit) => (edit.op === "window" ? [edit.box] : [])),
  ];
  const ids = (kind: HomeShortcut["kind"]) =>
    new Set(targets.filter((each) => each.kind === kind).map(({ target }) => target));
  const appIds = ids("app");
  for (const each of items) {
    if (each.kind === "component") {
      appIds.add(each.app);
    }
  }
  const [apps, hubs, metrics, skills, chats] = await Promise.all([
    visibleApps(context, appIds),
    visibleHubs(context, ids("hub")),
    metricAccess(context, items),
    ids("skill").size === 0 ? [] : skillsFor(context),
    ids("chat").size === 0 ? [] : (context.conversations?.list(context.person.email) ?? []),
  ]);
  return {
    apps: new Map(apps.filter((app) => app.archived === undefined).map((app) => [app.id, app])),
    hubs: new Set(hubs.map(({ hub }) => hub.id)),
    ...metrics,
    skills: new Set(skills.map(({ name }) => name)),
    personal: new Set(skills.filter(({ kind }) => kind === "personal").map(({ name }) => name)),
    chats: new Set(chats.map(({ id }) => id)),
  };
}

/** Leave both the space and the ids of hidden starting items free. During a catalog outage keep
 * the original references in storage, still subject to the same checks on every read. */
export async function startingLayoutFor(context: Context, layout: HomeLayout): Promise<HomeLayout> {
  const access = await audience(context, layout);
  if (access.catalogUnavailable) {
    const refs = new Set(metricRefs(layout.items));
    return visibleLayout(layout, { ...access, numbers: refs, metrics: refs });
  }
  return visibleLayout(layout, access);
}

export function checkAddition(access: Audience, edit: HomeEdit): void {
  if (edit.op === "window" && !available(access, edit.box)) {
    throw new CommandError("not_found", "This window is no longer available.");
  }
  if (edit.op !== "add") {
    return;
  }
  const tile = homeTileAt(edit.item);
  if (tile.kind === "link" && !safeLink(tile.target)) {
    throw new CommandError("invalid_input", "Choose an HTTPS link without a username or password.");
  }
  if (!canShow(access, tile) || shortcuts([tile]).some((icon) => !available(access, icon))) {
    throw new CommandError("not_found", "This shortcut or widget isn’t available to you.");
  }
  confirmComponent(access, tile);
}
function confirmComponent(access: Audience, tile: HomeTile): void {
  if (tile.kind === "component") {
    const app = access.apps.get(tile.app);
    if (app === undefined || !widgetComponents(app).some((each) => each.id === tile.component)) {
      throw new CommandError("not_found", "Choose a published component from home.widget.list.");
    }
  }
}

/** A starting layout can be seen by everyone. Never copy private content or window history. */
export function sharedLayout(layout: HomeLayout, access: Audience): HomeLayout {
  const share = (icon: HomeShortcut) =>
    icon.kind !== "link" &&
    icon.kind !== "chat" &&
    !(icon.kind === "skill" && access.personal.has(icon.target));
  const items = visibleLayout(layout, access).items.flatMap((item): HomeTile[] => {
    if (item.kind === "note") {
      return [];
    }
    if ("target" in item) {
      return share(item) ? [item] : [];
    }
    if (item.kind === "folder") {
      const inside = item.inside.filter(share);
      return item.inside.length > 0 && inside.length === 0 ? [] : [{ ...item, inside }];
    }
    if (item.kind === "component") {
      const { inputs, ...plain } = item;
      return [plain];
    }
    return [item];
  });
  return { ...layout, items, windows: [], filters: {} };
}
