// A hub's tabs (concept/apps.md#hubs): which app input each hub filter replaces in each app. A
// filter replaces the input with its own name, or the one the hub file maps it to, and only an
// input of its own type. Where an app has no such input, the filter doesn't apply to that tab.
import type { Checked } from "../apps/check.ts";
import { listedApp, readApp } from "../apps/files.ts";
import type { App, Input } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { appOf, inputsOf } from "./check.ts";
import type { Hub, HubApp, HubTab } from "./schema.ts";

/** How a hub's filters meet one app's inputs. */
export interface Binding {
  /** The app input each filter replaces, by filter name. */
  readonly inputs: Readonly<Record<string, string>>;
  /** The filters that don't apply to the app. */
  readonly unbound: readonly string[];
  /** What `dipper validate` and publish refuse. */
  readonly problems: readonly string[];
}

interface Bound {
  readonly input?: string;
  readonly problem?: string;
}

function bindFilter(hub: Hub, entry: HubApp, app: App, filter: string): Bound {
  const mapped = inputsOf(entry)[filter];
  const name = mapped ?? filter;
  const input = app.inputs?.[name];
  const shared = hub.filters?.[filter];
  const type = shared?.type;
  if (input === undefined) {
    return mapped === undefined
      ? {}
      : {
          problem: `The hub maps its filter ${filter} to the input ${name}, which the app ${app.id} doesn't have.`,
        };
  }
  if (input.type !== type) {
    return {
      problem: `The filter ${filter} is a ${String(type)}, but the app ${app.id}'s input ${name} is a ${input.type}.`,
    };
  }
  if (selectMismatch(input, shared)) {
    return {
      problem: `The filter ${filter} and the app ${app.id}'s input ${name} must both take one choice or both take several.`,
    };
  }
  return { input: name };
}

function selectMismatch(input: Input, shared: Input | undefined): boolean {
  return (
    input.type === "select" &&
    shared?.type === "select" &&
    (input.multiple === true) !== (shared.multiple === true)
  );
}

/** Binds each of the hub's filters to the app's inputs. */
export function bindTab(hub: Hub, entry: HubApp, app: App): Binding {
  const inputs: Record<string, string> = {};
  const unbound: string[] = [];
  const problems: string[] = [];
  for (const filter of Object.keys(hub.filters ?? {})) {
    const { input, problem } = bindFilter(hub, entry, app, filter);
    const taken = Object.entries(inputs).find(([, other]) => other === input)?.[0];
    if (problem !== undefined) {
      problems.push(problem);
    } else if (input !== undefined && taken !== undefined) {
      problems.push(
        `The filters ${taken} and ${filter} both replace the app ${app.id}'s input ${input}.`,
      );
    }
    if (input === undefined || problem !== undefined || taken !== undefined) {
      unbound.push(filter);
    } else {
      inputs[filter] = input;
    }
  }
  return { inputs, unbound, problems };
}

export type TabFiles = readonly (Checked | undefined)[];

/** Read each app once in a listing, validation or locked save. Never share between calls. */
export function tabFiles({ repoDir, weekStart }: Pick<Context, "repoDir" | "weekStart">) {
  const files = new Map<string, Promise<Checked | undefined>>();
  return async (entries: readonly HubApp[]): Promise<TabFiles> =>
    Promise.all(
      entries.map(async (entry) => {
        const id = appOf(entry);
        const file = files.get(id) ?? readApp(repoDir, id, weekStart);
        files.set(id, file);
        return file;
      }),
    );
}

export interface TabAccess {
  readonly files: TabFiles;
  readonly open: ReadonlyMap<string, App>;
  /** Existing private or broken apps must be kept in place. Missing ones may be removed. */
  readonly hidden: ReadonlySet<string>;
  /** A proposed tab can name neither a missing nor a hidden app. */
  readonly unseen: readonly string[];
}
export type ReadTabs = (entries: readonly HubApp[]) => Promise<TabAccess>;

/** A visible archive is editable but never an open tab. */
export function readTabsFor(context: Context): ReadTabs {
  const read = tabFiles(context);
  return async (entries) => {
    const files = await read(entries);
    const open = new Map<string, App>();
    const hidden = new Set<string>();
    const unseen: string[] = [];
    for (const [i, entry] of entries.entries()) {
      const id = appOf(entry);
      const checked = files[i];
      const app = listedApp(context, checked, "all");
      if (!app) {
        unseen.push(id);
        if (checked !== undefined) {
          hidden.add(id);
        }
      } else if (app.archived === undefined) {
        open.set(id, app);
      }
    }
    return { files, open, hidden, unseen };
  };
}

function tabOf(hub: Hub, entry: HubApp, app: App): HubTab {
  const { inputs, unbound } = bindTab(hub, entry, app);
  const { id, title, description } = app;
  return {
    app: id,
    title,
    ...(description === undefined ? {} : { description }),
    inputs: { ...inputs },
    unbound: [...unbound],
  };
}

/** The hub's tabs for the person, in the file's order. */
export function tabsFor(hub: Hub, open: TabAccess["open"]): HubTab[] {
  return hub.apps.flatMap((entry) => {
    const app = open.get(appOf(entry));
    return app === undefined ? [] : [tabOf(hub, entry, app)];
  });
}
