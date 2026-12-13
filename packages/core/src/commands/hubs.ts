// The hub commands (concept/apps.md#hubs): the list the Apps page's rail shows, one hub with the
// tabs the person can open, and saving or removing a whole hub file. A hub has no draft: a save
// checks it as dipper validate does and commits it as the person.
import { removingHub, type AfterRemoval } from "../notes/removal.ts";
import { changeHomes } from "../notes/lifecycle.ts";
import { strict } from "../strict.ts";
import Type from "typebox";
import { Document, isMap, isNode, parseDocument } from "yaml";
import { PublishedVersion } from "../apps/drafts/schema.ts";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../change-repo.ts";
import { keepFormat } from "../repo/yaml-print.ts";
import { checkHub } from "../hubs/check.ts";
import { appsNamedIn, checkHubText, findHub, hubFile, seen } from "../hubs/files.ts";
import { hubVersions, restorableHub } from "../hubs/history.ts";
import { hiddenIds, hiddenProblems, keepHidden, seenEntries, unseenIds } from "../hubs/hidden.ts";
import { Hub, HubId, HubSummary, LiveHub } from "../hubs/schema.ts";
import { hubCan, listSummaries } from "../hubs/summary.ts";
import { hubProblems } from "../hubs/validate.ts";

export const hubList = defineCommand({
  name: "hub.list",
  description:
    "Lists the hubs the person can see: their ids, titles, the apps in each the person can open, in tab order, and the names of their shared filters. A hub shows to anyone who can open one of its apps. Hubs with problems are left out until dipper validate passes.",
  input: Type.Object({}, strict),
  output: Type.Array(HubSummary),
  effects: "read",
  role: "viewer",
  run: async (_input, context) => ({ result: await listSummaries(context) }),
});

export const hubGet = defineCommand({
  name: "hub.get",
  description:
    "Returns a hub: its name and look, its shared filters, and its apps the person can open, as tabs in order, each with the app input every filter replaces and the filters that don't apply to it. Archived apps and apps hidden from the person are left out. An editor also gets the hub's apps they can see as its file lists them, to change and save with hub.save, and how many apps it holds that they can't see. A hub none of whose apps the person can open, or one with problems, answers not_found, like a missing one.",
  input: Type.Object({ hub: HubId }, strict),
  output: LiveHub,
  effects: "read",
  role: "viewer",
  run: async ({ hub: id }, context) => {
    const {
      hub: { apps, ...hub },
      tabs,
      read,
    } = await findHub(context, id);
    const can = hubCan(context);
    const editable = can.edit ? seenEntries(context, apps, read) : {};
    return { result: { ...hub, ...editable, tabs, can } };
  },
});

/** What a save refuses of the caller's hub: the file's own problems, and apps they can't see. */
async function ownProblems(context: Context, hub: Hub): Promise<string[]> {
  const checked = checkHub(hub, context.weekStart);
  if (!checked.ok) {
    return [...checked.problems];
  }
  // Each app the hub names is one the person can see, so a save reveals no app they can't: one
  // hidden from them is refused as a missing one is.
  return (await unseenIds(context, hub.apps)).map((id) => `There is no app ${id}.`);
}

/** The hub to write and the stored apps hidden from the person, which it keeps in place. */
interface Kept {
  readonly hub: Hub;
  /** The hub as stored, when it is there and reads without problems. */
  readonly stored?: Hub;
  readonly hidden: ReadonlySet<string>;
}

/**
 * Whether the person may replace a stored hub file with problems, which shows to no one: when
 * they can see every app it names, or, where its apps can't be read, when they are an admin.
 */
async function mayMend(context: Context, text: string): Promise<boolean> {
  const named = appsNamedIn(text);
  return named === undefined
    ? context.person.admin
    : (await hiddenIds(context, named)).length === 0;
}

/**
 * The caller's hub with the stored one's hidden apps kept. Throws when the stored hub is one the
 * person can't see, without saying what it holds.
 */
async function keepStored(context: Context, hub: Hub, before: string | undefined): Promise<Kept> {
  const kept = { hub, hidden: new Set<string>() };
  if (before === undefined) {
    return kept;
  }
  const checked = checkHubText(before, hub.id, context.weekStart);
  const visible = checked.ok ? await seen(context, checked.hub) : await mayMend(context, before);
  if (!visible) {
    throw new CommandError("invalid_input", `The id ${hub.id} is taken. Choose another.`);
  }
  if (!checked.ok) {
    return kept;
  }
  const hidden = new Set(await hiddenIds(context, checked.hub.apps));
  const apps = keepHidden(checked.hub.apps, hidden, hub.apps);
  return { hub: { ...hub, apps }, stored: checked.hub, hidden };
}

/**
 * What a save refuses about the hub it writes: a hub with no tab the person can open, which would
 * shut them out of it, then the apps' and Cube's problems.
 */
async function savedProblems(context: Context, hub: Hub, kept: Kept): Promise<string[]> {
  if (!(await seen(context, kept.hub))) {
    return ["The hub needs an app you can open that isn't archived."];
  }
  const groups = listGroups(await readAccessFile(context.repoDir));
  const { repoDir, cube, weekStart } = context;
  return [
    ...(await hubProblems(hub, { repoDir, cube, weekStart, groups })),
    ...(kept.stored === undefined
      ? []
      : hiddenProblems({ ...kept, stored: kept.stored, saved: kept.hub })),
  ];
}

function refuseAny(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** The comment above a file's first line, which yaml keeps on the first key without a blank line. */
function topComment(text: string): string | null | undefined {
  const doc = parseDocument(text);
  if (doc.commentBefore !== null) {
    return doc.commentBefore;
  }
  const first = isMap(doc.contents) ? doc.contents.items[0]?.key : undefined;
  return isNode(first) ? first.commentBefore : undefined;
}

/** The hub's fields in the order its file lists them, whatever order the caller sent. */
function inFileOrder({ id, title, description, icon, color, apps, filters }: Hub): Hub {
  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...(icon === undefined ? {} : { icon }),
    ...(color === undefined ? {} : { color }),
    apps,
    ...(filters === undefined ? {} : { filters }),
  };
}

/** The hub file's text, keeping the comment above the old file's first line. */
function textOf(before: string | undefined, hub: Hub): string {
  const doc = new Document(inFileOrder(hub));
  if (before !== undefined) {
    doc.commentBefore = topComment(before) ?? null;
  }
  keepFormat(doc);
  return doc.toString();
}

export const hubSave = defineCommand({
  name: "hub.save",
  description:
    "Saves a whole hub, new or changed, and commits hubs/<id>.yaml as the person: its title, description, icon and color, its apps in tab order, and the filters it shares across them. Give every field the hub keeps: anything left out is removed. Read the hub with hub.get first to change one part. The hub's apps the person can't see stay where they are: leave them out. While it holds any, its filters keep their names, types, and order. It is refused, and nothing is written, when a hub with that id exists that the person can't see, the hub names an app that doesn't exist or that the person can't see, a filter doesn't fit an app's input, or a filter's dimension isn't in the Cube model. Any editor can save any hub.",
  input: Hub,
  output: HubSummary,
  effects: "write",
  role: "editor",
  run: async (hub, context) => {
    let changed = false;
    await changeRepoFile(
      context,
      hubFile(hub.id),
      async (before) => {
        // Inside the write lock, so the hub and its apps' sharing are read as the save finds them.
        const kept = await keepStored(context, hub, before);
        refuseAny(await ownProblems(context, hub));
        refuseAny(await savedProblems(context, hub, kept));
        const text = textOf(before, kept.hub);
        changed = text !== before;
        return {
          text,
          message: `${before === undefined ? "Create" : "Update"} hub "${hub.title}"`,
          result: undefined,
        };
      },
      () => {
        if (changed) {
          changeHomes(context, [`hub:${hub.id}`]);
        }
      },
    );
    const [summary] = (await listSummaries(context)).filter(({ id }) => id === hub.id);
    if (summary === undefined) {
      throw new CommandError("not_found", `There is no hub ${hub.id}.`);
    }
    return { result: summary };
  },
});

export const hubRemove = defineCommand({
  name: "hub.remove",
  description:
    "Removes a hub, deleting hubs/<id>.yaml in a commit as the person. Its apps stay as they are, and git keeps the file. Use hub.history and hub.restore to bring it back. Any editor who can see the hub can.",
  input: Type.Object({ hub: HubId }, strict),
  output: Type.Object({ hub: HubId }, strict),
  effects: "write",
  role: "editor",
  run: async ({ hub: id }, context) => {
    let cleanup: AfterRemoval | undefined;
    await changeRepoFile(
      context,
      hubFile(id),
      async () => {
        const { hub } = await findHub(context, id);
        cleanup = await removingHub(context, hub);
        return { text: undefined, message: `Remove hub "${hub.title}"`, result: undefined };
      },
      () => {
        cleanup?.();
      },
    );
    return { result: { hub: id } };
  },
});

export const hubHistory = defineCommand({
  name: "hub.history",
  description:
    "Lists a hub's restorable versions from the workspace repo, newest first, even after it was removed. Shows only versions whose apps the editor can open. Use the full commit from this list with hub.restore.",
  input: Type.Object({ hub: HubId }, strict),
  output: Type.Array(PublishedVersion),
  effects: "read",
  mcp: "developer",
  role: "editor",
  run: async ({ hub }, context) => ({ result: await hubVersions(context, hub) }),
});

export const hubRestore = defineCommand({
  name: "hub.restore",
  description:
    "Brings back a removed hub from a full commit returned by hub.history. Restores its title, tabs and filters after checking all its apps and filters. Refuses if a hub with that id already exists.",
  guidance: "Read hub.history first. Ask before restoring the version the editor chooses.",
  input: Type.Object(
    {
      hub: HubId,
      commit: Type.String({
        pattern: "^[a-f0-9]{40}$",
        description: "The full commit from hub.history.",
      }),
    },
    strict,
  ),
  output: Type.Object({ hub: HubId }, strict),
  effects: "write",
  mcp: "developer",
  role: "editor",
  run: async ({ hub: id, commit }, context) => {
    await changeRepoFile(context, hubFile(id), async (before) => {
      if (before !== undefined) {
        throw new CommandError("conflict", `A hub with id ${id} already exists.`);
      }
      const { hub, text } = await restorableHub(context, id, commit);
      refuseAny(await savedProblems(context, hub, { hub, hidden: new Set() }));
      return { text, message: `Restore hub "${hub.title}"`, result: undefined };
    });
    return { result: { hub: id } };
  },
});
