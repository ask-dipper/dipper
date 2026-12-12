// Hub files in the client repo: hubs/<id>.yaml (concept/apps.md#hubs).
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import type { Checked } from "../apps/check.ts";
import { readApp } from "../apps/files.ts";
import type { Weekday } from "../dates/calendar.ts";
import { ifMissing, repoText } from "../repo/files.ts";
import { parsedFiles } from "../repo/parsed-files.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appOf, checkHub, type CheckedHub } from "./check.ts";
import { AppId } from "@dipper/contracts";
import type { Hub, HubTab } from "./schema.ts";
import { readTabApps, tabApp, tabsFor } from "./tabs.ts";

const SUFFIX = ".yaml";
const checkedHubs = parsedFiles<CheckedHub>((checked) => checked.ok);

/** The hub file's path in the client repo, such as hubs/sales.yaml. */
export function hubFile(id: string): string {
  return join("hubs", `${id}${SUFFIX}`);
}

/** The ids of the hub files under hubs/, sorted. */
export async function listHubIds(repoDir: string): Promise<string[]> {
  const entries = await readdir(join(repoDir, "hubs"), { withFileTypes: true }).catch(
    ifMissing([]),
  );
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(SUFFIX))
    .map((entry) => entry.name.slice(0, -SUFFIX.length))
    .toSorted();
}

/** Checks a hub file's text. Its id must match the file's name. */
export function checkHubText(text: string, id: string, weekStart: Weekday): CheckedHub {
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    return { ok: false, problems: document.errors.map((error) => error.message) };
  }
  const checked = checkHub(document.toJS(), weekStart);
  if (!checked.ok || checked.hub.id === id) {
    return checked;
  }
  return {
    ok: false,
    problems: [`The hub's id is ${checked.hub.id}, but its file is ${id}${SUFFIX}.`],
  };
}

/**
 * The apps a hub file names, read loosely from a file that may have problems. Undefined when its
 * apps can't be read.
 */
export function appsNamedIn(text: string): string[] | undefined {
  const document = parseDocument(text);
  const apps: unknown = document.errors.length > 0 ? undefined : document.get("apps");
  if (!isSeq(apps)) {
    return undefined;
  }
  const named = apps.items.map((item) =>
    isMap(item) ? item.get("app") : isScalar(item) ? item.value : undefined,
  );
  return named.every((id) => Value.Check(AppId, id)) ? named : undefined;
}

/** The hub file's text as published, or undefined when there is none. */
async function hubText(repoDir: string, id: string): Promise<string | undefined> {
  return repoText(repoDir, hubFile(id));
}

/** Reads and checks a hub file. Undefined when the hub doesn't exist. */
export async function readHub(
  repoDir: string,
  id: string,
  weekStart: Weekday,
): Promise<CheckedHub | undefined> {
  const text = await hubText(repoDir, id);
  return text === undefined
    ? undefined
    : checkedHubs([repoDir, id, weekStart], text, () => checkHubText(text, id, weekStart));
}

export interface VisibleHub {
  readonly hub: Hub;
  readonly apps: string[];
}

interface OpenedHub {
  readonly hub: Hub;
  readonly tabs: HubTab[];
  /** The same files used to decide which tabs to show, in the hub's original order. */
  readonly read: readonly (Checked | undefined)[];
}

async function readVisible(context: Context, id: string): Promise<OpenedHub | undefined> {
  const checked = await readHub(context.repoDir, id, context.weekStart);
  if (checked?.ok !== true) {
    return undefined;
  }
  const { hub } = checked;
  const read = await readTabApps(context, hub);
  const tabs = tabsFor(context, hub, read);
  return tabs.length === 0 ? undefined : { hub, tabs, read };
}

/** A hub shows to anyone who can open at least one of its apps (concept/apps.md#hubs). */
export async function seen(context: Context, hub: Hub): Promise<boolean> {
  return (await readTabApps(context, hub)).some(
    (checked) => tabApp(context, checked) !== undefined,
  );
}

/** A list only needs app ids. Check each app once for this person and this list, across hubs. */
function visibleTabs(context: Context) {
  const visible = new Map<string, Promise<boolean>>();
  const check = async (id: string) =>
    tabApp(context, await readApp(context.repoDir, id, context.weekStart)) !== undefined;
  return async (hub: Hub): Promise<string[]> => {
    const ids = hub.apps.map(appOf);
    const shown = await Promise.all(
      ids.map(async (id) => {
        const result = visible.get(id) ?? check(id);
        visible.set(id, result);
        return result;
      }),
    );
    return ids.filter((_, i) => shown[i] === true);
  };
}

/** The hubs the person can see. Hubs with problems are left out until dipper validate passes. */
export async function visibleHubs(
  context: Context,
  only?: ReadonlySet<string>,
): Promise<VisibleHub[]> {
  if (only?.size === 0) {
    return [];
  }
  const ids = await listHubIds(context.repoDir);
  const tabs = visibleTabs(context);
  const hubs = await Promise.all(
    ids
      .filter((id) => only === undefined || only.has(id))
      .map(async (id) => {
        const checked = await readHub(context.repoDir, id, context.weekStart);
        if (checked?.ok !== true) {
          return [];
        }
        const apps = await tabs(checked.hub);
        return apps.length === 0 ? [] : [{ hub: checked.hub, apps }];
      }),
  );
  return hubs.flat();
}

/** The hub, when the person can see it. Throws not_found otherwise, as for a missing one. */
export async function findHub(context: Context, id: string): Promise<OpenedHub> {
  const hub = await readVisible(context, id);
  if (hub === undefined) {
    throw new CommandError("not_found", `There is no hub ${id}.`);
  }
  return hub;
}
