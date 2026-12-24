// A hub's tabs (concept/apps.md#hubs): which app input each hub filter replaces in each app. A
// filter replaces the input with its own name, or the one the hub file maps it to, and only an
// input of its own type. Where an app has no such input, the filter doesn't apply to that tab.
import type { Checked } from "../apps/check.ts";
import { readApp } from "../apps/files.ts";
import { canSee } from "../apps/permissions.ts";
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

/** Each entry's app as its file reads, in order. Undefined for an app that is missing. */
export async function readTabApps(
  context: Pick<Context, "repoDir" | "weekStart">,
  apps: readonly HubApp[],
): Promise<(Checked | undefined)[]> {
  return Promise.all(
    apps.map(async (entry) => readApp(context.repoDir, appOf(entry), context.weekStart)),
  );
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

/** Missing, invalid, archived, and hidden apps never make a tab (concept/apps.md#archive). */
export function tabApp(context: Context, checked: Checked | undefined): App | undefined {
  if (checked?.ok !== true) {
    return undefined;
  }
  const { app } = checked;
  return app.archived === undefined && canSee(app, context.person) ? app : undefined;
}

/** The hub's tabs for the person, in the file's order. */
export function tabsFor(
  context: Context,
  hub: Hub,
  apps: readonly (Checked | undefined)[],
): HubTab[] {
  return hub.apps.flatMap((entry, i) => {
    const app = tabApp(context, apps[i]);
    return app === undefined ? [] : [tabOf(hub, entry, app)];
  });
}
