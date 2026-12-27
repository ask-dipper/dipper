// What the home page keeps for each person (concept/interface.md#home): the apps they pinned, and
// the apps they opened lately, read from the usage events. Both leave out an app that app.list
// wouldn't show the person, such as an archived one, and keep it in the store, so a restored app
// comes back where it was (concept/apps.md#archive).
import Type from "typebox";
import { listApps } from "../apps/files.ts";
import { appSubjects } from "../apps/subjects.ts";
import { findSubject, type SubjectEntry } from "../repo/subject.ts";
import { AppId } from "@dipper/contracts";
import { addDays } from "../dates/calendar.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { visibleHubs } from "../hubs/files.ts";
import { HubId } from "../hubs/schema.ts";
import { kept } from "../kept.ts";
import { pinIcon } from "../home/starter.ts";
import { homeToEdit, saveHome } from "../home/initial.ts";
import { arrange, nextId } from "../home/arrange.ts";
import { pinId, shortcuts } from "../home/references.ts";
import { HUB_PIN, PinnedApp } from "../home/pins.ts";
import { NOTHING, strict } from "../strict.ts";
import { NAMED_DAYS, RecentApp, type Opening } from "../usage/events.ts";
import { personOf } from "../access/person.ts";
import { currentViewer } from "../access/subjects.ts";
import { dayOf } from "../usage/rollup.ts";

/** Only the entries whose app the person would see in app.list. */
async function shown<T extends { readonly id: string }>(
  entries: readonly T[],
  context: Context,
): Promise<T[]> {
  const ids = new Set(entries.map(({ id }) => id));
  const listed = new Set((await listApps(context, ids)).map(({ id }) => id));
  return entries.filter(({ id }) => listed.has(id));
}

/** The ids of the hubs the person sees on the Apps page. */
async function listedHubs(context: Context, ids: ReadonlySet<string>): Promise<Set<string>> {
  return new Set((await visibleHubs(context, ids)).map(({ hub }) => hub.id));
}

/** The person's pins they can open now, apps and hubs, in the order they pinned them. */
export async function pinsShown(context: Context): Promise<PinnedApp[]> {
  const pins = await kept(context.homeDesks, "Pins are").pins.list(personOf(context));
  const appIds = new Set<string>();
  const hubIds = new Set<string>();
  for (const { id } of pins) {
    if (id.startsWith(HUB_PIN)) {
      hubIds.add(id.slice(HUB_PIN.length));
    } else {
      appIds.add(id);
    }
  }
  const [apps, hubs] = await Promise.all([listApps(context, appIds), listedHubs(context, hubIds)]);
  const listed = new Set(apps.map(({ id }) => id));
  return pins.flatMap((pin): PinnedApp[] => {
    if (!pin.id.startsWith(HUB_PIN)) {
      return listed.has(pin.id) ? [pin] : [];
    }
    const id = pin.id.slice(HUB_PIN.length);
    return hubs.has(id) ? [{ id, kind: "hub", pinnedAt: pin.pinnedAt }] : [];
  });
}

type Noun = "app" | "hub";

/** What a person pins: an app or a hub. */
interface Pinnable {
  /** What its pins' ids start with in the store. */
  readonly prefix: string;
  /** Whether the person sees it listed now. */
  readonly listed: (context: Context, id: string) => Promise<boolean>;
}

const PINNABLE: Readonly<Record<Noun, Pinnable>> = {
  app: { prefix: "", listed: async (context, id) => (await shown([{ id }], context)).length > 0 },
  hub: {
    prefix: HUB_PIN,
    listed: async (context, id) => (await listedHubs(context, new Set([id]))).has(id),
  },
};

/**
 * The app or the hub a pin command names, such as { app: "weekly-sales" } or { hub: "revenue" }.
 * Each key tags its member, so a wrong id is told only what that member wants (union-errors.ts).
 */
const PinInput = Type.Union(
  [
    Type.Object({ app: { ...AppId, presenceTag: true } }, strict),
    Type.Object({ hub: { ...HubId, presenceTag: true } }, strict),
  ],
  { description: "The app, as { app }, or the hub, as { hub }." },
);

function pinCommand(
  name: string,
  description: string,
  change: (context: Context, noun: Noun, id: string) => Promise<void>,
): Command {
  return defineCommand({
    name,
    description: `${description}, in the order you pinned them.`,
    input: PinInput,
    output: Type.Array(PinnedApp),
    effects: "write",
    role: "viewer",
    // Pins belong to the home page, so Claude and ChatGPT only read them.
    mcp: false,
    example: { app: "weekly-sales" },
    run: async (given, context) => {
      kept(context.homeDesks, "Pins are");
      await ("app" in given
        ? change(context, "app", given.app)
        : change(context, "hub", given.hub));
      return { result: await pinsShown(context) };
    },
  });
}

export const pinAdd = pinCommand(
  "pin.add",
  "Pins an app or a hub to your home page. Pins are yours alone. Returns your pins, apps and hubs",
  async (context, noun, id) => {
    const { prefix, listed } = PINNABLE[noun];
    if (!(await listed(context, id))) {
      // The same answer as reading it, so a hidden one can't be found by pinning it.
      throw new CommandError("not_found", `There is no ${noun} ${id}.`);
    }
    const { data, version } = await homeToEdit(context);
    if (data.pins.some((pin) => pin.id === prefix + id)) {
      return;
    }
    const item = pinIcon(prefix + id, nextId(data.layout.items, "pin"));
    await saveHome(context, version, {
      ...data,
      layout: arrange(data.layout, { op: "add", item }),
    });
  },
);

export const pinRemove = pinCommand(
  "pin.remove",
  "Removes an app or a hub from your home page's pins, and is fine with one that isn't pinned. Returns your pins, apps and hubs",
  async (context, noun, id) => {
    const target = PINNABLE[noun].prefix + id;
    const { data, version } = await homeToEdit(context);
    const icons = shortcuts(data.layout.items).filter((icon) => pinId(icon) === target);
    if (icons.length === 0) {
      return;
    }
    const layout = icons.reduce(
      (next, icon) => arrange(next, { op: "remove", id: icon.id }),
      data.layout,
    );
    await saveHome(context, version, { ...data, layout });
  },
);

export const pinList = defineCommand({
  name: "pin.list",
  description:
    "Lists the apps and hubs you pinned to your home page, in the order you pinned them. A hub's entry has kind: hub. A pin to an archived app or hub is kept, and left out until it is restored.",
  input: NOTHING,
  output: Type.Array(PinnedApp),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({ result: await pinsShown(context) }),
});

function currentName(
  entries: readonly SubjectEntry[],
  legacy: ReadonlySet<string>,
  { subject, id }: Opening,
) {
  if (!subject) {
    return legacy.has(id) ? id : undefined;
  }
  const app = findSubject(entries, subject);
  return app?.archived === true ? undefined : app?.name;
}

/** A recorded reference follows its definition even when a new app takes its old name.
 * Unlinked opens are only for legacy apps, before either side has a stable identity. */
async function recentApps(context: Context, opened: readonly Opening[]): Promise<RecentApp[]> {
  if (!opened.length) {
    return [];
  }
  const entries = await appSubjects(context);
  const legacy = new Set(
    entries
      .filter(
        ({ visible, archived, id, damaged }) =>
          visible && archived !== true && id === undefined && damaged !== true,
      )
      .map((entry) => entry.name),
  );
  const recent = new Map<string, RecentApp>();
  for (const opening of opened) {
    const name = currentName(entries, legacy, opening);
    if (name !== undefined && !recent.has(name)) {
      recent.set(name, { id: name, openedAt: opening.openedAt });
    }
  }
  return [...recent.values()];
}

export const appRecent = defineCommand({
  name: "app.recent",
  description:
    "Lists the apps you opened in the last 90 days, each with when you last opened it, most recent first. Set hubs to true to include the hubs you opened, marked with kind hub.",
  input: Type.Object({ hubs: Type.Optional(Type.Boolean()) }, strict),
  output: Type.Array(RecentApp),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ hubs }, caller) => {
    if (caller.principalId === null) {
      return { result: [] };
    }
    const context = await currentViewer(caller);
    const usage = kept(context.usage, "Opened apps are");
    // The days whose events still name people (usage/rollup.ts).
    const since = `${addDays(dayOf(context.now()), -NAMED_DAYS)}T00:00:00.000Z`;
    const { principalId } = context;
    const apps = await recentApps(
      context,
      await usage.opened(personOf(context), since, "app.get", principalId),
    );
    if (hubs !== true) {
      return { result: apps };
    }
    const opened = await usage.opened(personOf(context), since, "hub.get", principalId);
    const allowed = await listedHubs(context, new Set(opened.map(({ id }) => id)));
    const recent = opened
      .filter(({ id }) => allowed.has(id))
      .map((item) => ({ ...item, kind: "hub" as const }));
    return {
      result: [...apps, ...recent].toSorted((a, b) => b.openedAt.localeCompare(a.openedAt)),
    };
  },
});
