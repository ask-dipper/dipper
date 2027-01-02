// The app's settings menu as app.set changes it (concept/interface.md#app-and-hub-pages): each
// setting's change to the app file, how they commit together, and the checks on who it is shared
// with and handed to.
import Type from "typebox";
import { accessNames, listPeople, type AccessNames } from "../access/access.ts";
import { personKey } from "../access/person.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Change } from "./change.ts";
import type { KeyChange } from "./edit.ts";
import { findApp, openApp } from "./files.ts";
import {
  Color,
  Icon,
  Instructions,
  type Look,
  Title,
  SharedPeople,
  type SharedPerson,
  Visibility,
  type App,
} from "@dipper/contracts";
import { canLock, canSetOwner, mustSet, sharingOf } from "./permissions.ts";

export const COMMITS = "The change is committed to the client repo, like a publish.";

type Access = NonNullable<App["access"]>;

/** The commit's one line for a change to who sees an app. */
function sharingMessage(title: string, { visibility, groups = [], people = [] }: Access): string {
  const named = people.map(({ email, can }) => `${email} (${can})`);
  if (visibility === "workspace") {
    return `Share app "${title}" with ${["the workspace", ...named].join(", ")}`;
  }
  return groups.length + named.length === 0
    ? `Restrict app "${title}" to its owner and admins`
    : `Share app "${title}" with ${[...groups, ...named].join(", ")}`;
}

/** Only groups listed in access.yaml can be named on a restricted app. */
async function checkedGroups(
  context: Context,
  visibility: Visibility,
  groups: readonly string[],
): Promise<AccessNames> {
  if (visibility === "workspace" && groups.length > 0) {
    throw new CommandError(
      "invalid_input",
      "A workspace app names no groups, since everyone who can sign in sees it.",
    );
  }
  const access = await readAccessFile(context.repoDir);
  const names = accessNames(access);
  const scopes = names.scopes.filter((scope) => groups.includes(scope));
  if (scopes.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${scopes.join(", ")} ${scopes.length === 1 ? "is a scope" : "are scopes"}, not a group. A scope decides what people see inside the app, and never opens it: share the app with a group.`,
    );
  }
  const unknown = groups.filter((group) => !names.groups.includes(group));
  if (unknown.length > 0) {
    throw new CommandError("invalid_input", `access.yaml has no group ${unknown.join(", ")}.`);
  }
  return names;
}

/** The person's email as access.yaml lists it. Throws when it doesn't. */
function listedEmail(access: string, asked: string): string {
  const listed = listPeople(access).find((email) => personKey(email) === personKey(asked));
  if (listed === undefined) {
    throw new CommandError("invalid_input", `${asked} isn't listed in access.yaml.`);
  }
  return listed;
}

/** The people to share with, each once and by the email access.yaml lists. */
async function checkedPeople(
  context: Context,
  people: readonly SharedPerson[],
): Promise<SharedPerson[]> {
  const access = await readAccessFile(context.repoDir);
  const named = people.map(({ email, can }) => ({ email: listedEmail(access, email), can }));
  const emails = named.map(({ email }) => email);
  const twice = emails.find((email, at) => emails.indexOf(email) !== at);
  if (twice !== undefined) {
    throw new CommandError("invalid_input", `${twice} is named twice. Give them one level.`);
  }
  return named;
}

/** Opens the app to change its settings. An archived one is refused: it is restored on its own first. */
async function toSet(context: Context, id: string): Promise<App> {
  const app = await openApp(context, id);
  mustSet(app, context.person);
  return app;
}

/** The settings app.set changes, each left out to keep it as it is. */
export interface Settings {
  readonly title?: string;
  readonly description?: string | null;
  /** A new icon or color, or null for the plain one. */
  readonly icon?: Look["icon"] | null;
  readonly color?: Look["color"] | null;
  /** The folder to list it in, or null for none. */
  readonly folder?: string | null;
  /** How a spreadsheet must be changed, or null for none. */
  readonly instructions?: string | null;
  readonly visibility?: Visibility;
  readonly groups?: readonly string[];
  /** Everyone it is shared with by name, in place of those named now. */
  readonly people?: readonly SharedPerson[];
  readonly owner?: string;
  readonly locked?: boolean;
  readonly archived?: boolean;
}

const plain = (verb: string) => (app: App) => `${verb} app "${app.title}"`;

/** Sets the key to the value, or removes it for null. */
const keyOf = (key: string, value: string | null): KeyChange =>
  value === null ? { key } : { key, value };

function rename(title: string): Change {
  return {
    open: toSet,
    keys: () => [{ key: "title", value: title }],
    message: (app) => `Rename app "${app.title}" to "${title}"`,
  };
}

function describeApp(description: string | null): Change {
  return {
    open: toSet,
    keys: () => [keyOf("description", description)],
    message: plain(description === null ? "Clear the description of" : "Change the description of"),
  };
}

function setLook({ icon, color }: Pick<Settings, "icon" | "color">): Change {
  return {
    open: toSet,
    keys: () => [
      ...(icon === undefined ? [] : [keyOf("icon", icon)]),
      ...(color === undefined ? [] : [keyOf("color", color)]),
    ],
    message: plain("Set the icon of"),
  };
}

function moveTo(folder: string | null): Change {
  return {
    open: toSet,
    keys: () => [keyOf("folder", folder)],
    message: (app) =>
      folder === null
        ? `Take app "${app.title}" out of its folder`
        : `Move app "${app.title}" to the folder "${folder}"`,
  };
}

/** A spreadsheet saves these at once, as it does its cells. Any other app keeps them in its draft. */
function instruct(instructions: string | null): Change {
  return {
    open: async (context, id) => {
      const app = await toSet(context, id);
      if (app.workbook === undefined) {
        const draft =
          app.custom === undefined
            ? "app.edit's app.instructions change"
            : "app.custom.edit's instructions";
        throw new CommandError(
          "invalid_input",
          `Only a spreadsheet's instructions are saved here. Change this app's in its draft, with ${draft}.`,
        );
      }
      return app;
    },
    keys: () => [keyOf("instructions", instructions)],
    message: plain(
      instructions === null ? "Remove the instructions of" : "Change the instructions of",
    ),
  };
}

type Sharing = Pick<Settings, "visibility" | "groups" | "people">;

/** Who sees the app once it is shared this way: what the change leaves out stays as it is. */
function accessAfter(app: App, sharing: Sharing): Access {
  const { visibility, groups, people } = { ...sharingOf(app), ...sharing };
  return {
    visibility,
    ...(groups.length === 0 ? {} : { groups: [...groups] }),
    ...(people.length === 0 ? {} : { people: [...people] }),
  };
}

function share(sharing: Sharing): Change {
  return {
    open: toSet,
    keys: (app) => [{ key: "access", value: accessAfter(app, sharing) }],
    message: (app) => sharingMessage(app.title, accessAfter(app, sharing)),
  };
}

/**
 * Hands it to the owner access.yaml lists. Refused before it is looked for, so only admins learn
 * which exist this way.
 */
async function setOwner(context: Context, id: string, owner: string): Promise<Change> {
  const open = async (opening: Context, named: string): Promise<App> => {
    const app = await openApp(opening, named);
    if (!canSetOwner(opening.person)) {
      throw new CommandError("forbidden", "Only admins change an app's owner.");
    }
    return app;
  };
  await open(context, id);
  const listed = listedEmail(await readAccessFile(context.repoDir), owner);
  return {
    open,
    keys: () => [{ key: "owner", value: listed }],
    message: (app) => `Set owner of app "${app.title}" to ${listed}`,
  };
}

function lock(locked: boolean): Change {
  return {
    open: async (context, id) => {
      const app = await openApp(context, id);
      if (!canLock(app, context.person)) {
        throw new CommandError("forbidden", "Only an app's owner and admins lock or unlock it.");
      }
      return app;
    },
    keys: () => [locked ? { key: "locked", value: true } : { key: "locked" }],
    message: plain(locked ? "Lock" : "Unlock"),
  };
}

/** Archives the app, or brings an archived one back. */
function archive(context: Context, archived: boolean): Change {
  if (!archived) {
    return {
      open: async (opening, id) => {
        const app = await findApp(opening, id);
        mustSet(app, opening.person);
        return app;
      },
      keys: () => [{ key: "archived" }],
      message: plain("Restore"),
    };
  }
  const by = { by: context.person.email, at: context.now().toISOString() };
  return {
    open: toSet,
    keys: () => [{ key: "archived", value: by }],
    message: plain("Archive"),
  };
}

/** The changes to what the app says of itself, in the order the menu lists them. */
function ownChanges(settings: Settings): Change[] {
  const { title, description, icon, color, folder, instructions } = settings;
  const changes: Change[] = [];
  if (title !== undefined) {
    changes.push(rename(title));
  }
  if (description !== undefined) {
    changes.push(describeApp(description));
  }
  if (icon !== undefined || color !== undefined) {
    changes.push(setLook({ icon, color }));
  }
  if (folder !== undefined) {
    changes.push(moveTo(folder));
  }
  if (instructions !== undefined) {
    changes.push(instruct(instructions));
  }
  return changes;
}

/** The changes the settings name, in the order the menu lists them. */
async function changesOf(context: Context, id: string, settings: Settings): Promise<Change[]> {
  const { visibility, groups, people, owner, locked } = settings;
  const changes = ownChanges(settings);
  if (visibility !== undefined || people !== undefined) {
    changes.push(
      share({
        ...(visibility === undefined ? {} : { visibility, groups: groups ?? [] }),
        ...(people === undefined ? {} : { people: await checkedPeople(context, people) }),
      }),
    );
  }
  if (owner !== undefined) {
    changes.push(await setOwner(context, id, owner));
  }
  if (locked !== undefined) {
    changes.push(lock(locked));
  }
  return changes;
}

/** The changes as one, in one commit. */
function together([first, ...rest]: readonly Change[]): Change {
  if (first === undefined) {
    throw new CommandError("invalid_input", "Name a setting to change.");
  }
  const changes = [first, ...rest];
  return {
    open: async (opening, named) => {
      await Promise.all(rest.map(async (each) => each.open(opening, named)));
      return first.open(opening, named);
    },
    keys: (app) => changes.flatMap(({ keys }) => keys(app)),
    message: (app) => changes.map((each) => each.message(app)).join("; "),
  };
}

/**
 * One change that makes every change the settings name, in one commit. Archiving or restoring
 * goes on its own, since an archived app changes in nothing else.
 */
export async function settingsChange(
  context: Context,
  id: string,
  settings: Settings,
): Promise<Change> {
  if (settings.groups !== undefined && settings.visibility === undefined) {
    throw new CommandError("invalid_input", "Give visibility with groups.");
  }
  const changes = await changesOf(context, id, settings);
  if (settings.archived !== undefined) {
    if (changes.length > 0) {
      throw new CommandError(
        "invalid_input",
        "Archive or restore an app on its own, then change its other settings.",
      );
    }
    return archive(context, settings.archived);
  }
  const change = together(changes);
  const { visibility, groups = [], people } = settings;
  if (visibility === undefined && people === undefined) {
    return change;
  }
  const sharing = await checkedGroups(context, visibility ?? "restricted", groups);
  return { ...change, sharing };
}

/** What app.set takes beside the app: each setting, left out to keep it as it is. */
export const SettingsInput = {
  title: Type.Optional(
    Type.String({
      ...Title,
      description: "A new title, on one line, with no space at either end.",
    }),
  ),
  description: Type.Optional(
    Type.Union([Type.String({ minLength: 1 }), Type.Null()], {
      description: "A short description of what the app shows, or null to remove it.",
    }),
  ),
  icon: Type.Optional(
    Type.Union([Icon, Type.Null()], { description: "A new icon, or null for the plain one." }),
  ),
  color: Type.Optional(
    Type.Union([Color, Type.Null()], { description: "A new color, or null for the plain one." }),
  ),
  folder: Type.Optional(
    Type.Union([Type.String({ ...Title }), Type.Null()], {
      description:
        "The folder to list it in on the Apps page, by name, or null to take it out of its folder. Naming a new folder makes it, and one with no apps left is gone. app.list says which folder each app is in.",
    }),
  ),
  instructions: Type.Optional(
    Type.Union([Instructions, Type.Null()], {
      description:
        "For a spreadsheet only: how it must be changed, in Markdown, replacing the whole text it had, or null to remove it. Everyone who can open it can read it. Any other app's are changed in its draft, with app.edit or app.custom.edit.",
    }),
  ),
  visibility: Type.Optional(Visibility),
  groups: Type.Optional(
    Type.Array(Type.String({ minLength: 1 }), {
      uniqueItems: true,
      description:
        "With visibility restricted, the groups from access.yaml that see the app, replacing the ones it named. Leave out for a workspace app.",
    }),
  ),
  people: Type.Optional({
    ...SharedPeople,
    description:
      "The people it is shared with by name, beside its groups, replacing the ones it named: each one's email in access.yaml, and whether they can view, comment, or edit. Edit lets them change and publish this app whatever their role. Left out, they stay as they are, whatever visibility says; an empty list removes them.",
  }),
  owner: Type.Optional(
    Type.String({
      minLength: 3,
      description: "A new owner: the email of a person in access.yaml.",
    }),
  ),
  locked: Type.Optional(
    Type.Boolean({
      description: "True locks it, so only its owner and admins edit it; false unlocks it.",
    }),
  ),
  archived: Type.Optional(
    Type.Boolean({
      description:
        "True archives it, hiding it from everyone without deleting it; false brings it back. On its own.",
    }),
  ),
};
