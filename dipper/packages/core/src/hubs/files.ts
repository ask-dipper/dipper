// Hub files in the client repo: hubs/<id>.yaml (concept/apps.md#hubs).
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import type { Weekday } from "../dates/calendar.ts";
import { readDocument } from "../parse.ts";
import { repoText } from "../repo/files.ts";
import { ifMissing, CommandError } from "../errors.ts";
import { parsedFiles } from "../repo/parsed-files.ts";
import type { Context } from "../command.ts";
import { checkHub, type CheckedHub } from "./check.ts";
import { AppId } from "@dipper/contracts";
import type { Hub, HubTab } from "./schema.ts";
import { readTabsFor, tabsFor } from "./tabs.ts";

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
  const read = readDocument(parseDocument(text));
  if ("problems" in read) {
    return { ok: false, problems: read.problems };
  }
  const checked = checkHub(read.value, weekStart);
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

/** Reads and checks a hub file. Undefined when the hub doesn't exist. */
export async function readHub(
  repoDir: string,
  id: string,
  weekStart: Weekday,
): Promise<CheckedHub | undefined> {
  const text = await repoText(repoDir, hubFile(id));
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
  readonly hidden: ReadonlySet<string>;
}

/** A hub shows to anyone who can open at least one of its apps (concept/apps.md#hubs). */
export async function seen(context: Context, hub: Hub): Promise<boolean> {
  const { open } = await readTabsFor(context)(hub.apps);
  return open.size > 0;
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
  const read = readTabsFor(context);
  const hubs = await Promise.all(
    ids
      .filter((id) => only === undefined || only.has(id))
      .map(async (id) => {
        const checked = await readHub(context.repoDir, id, context.weekStart);
        if (checked?.ok !== true) {
          return [];
        }
        const apps = [...(await read(checked.hub.apps)).open.keys()];
        return apps.length === 0 ? [] : [{ hub: checked.hub, apps }];
      }),
  );
  return hubs.flat();
}

/** The hub, when the person can see it. Throws not_found otherwise, as for a missing one. */
export async function findHub(context: Context, id: string): Promise<OpenedHub> {
  const checked = await readHub(context.repoDir, id, context.weekStart);
  if (checked?.ok === true) {
    const { hub } = checked;
    const { open, hidden } = await readTabsFor(context)(hub.apps);
    const tabs = tabsFor(hub, open);
    if (tabs.length > 0) {
      return { hub, tabs, hidden };
    }
  }
  throw new CommandError("not_found", `There is no hub ${id}.`);
}
