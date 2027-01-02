// Who can see and change an app (concept/access.md, concept/edit-lifecycle.md). Every surface gets
// these rules from the command layer, which also tells the page what to offer (AppCan).
import { Value } from "typebox/value";
import { parse } from "yaml";
import { hasRole, makesAnalyses, readsWarehouse, type Person } from "../access/access.ts";
import { personKey } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { HIDDEN_CODE, type App, type AppCan, type SharedPerson } from "@dipper/contracts";

type Access = NonNullable<App["access"]>;

/** The settings of an app that decide who sees and changes it. */
export type Shared = Pick<App, "owner" | "locked" | "archived" | "access" | "analysis">;

export function isOwner(app: Shared, person: Person): boolean {
  return app.owner?.toLowerCase() === person.email.toLowerCase();
}

/** Who an app is shared with. Without `access`, it is restricted and names nobody. */
export function sharingOf({ access }: Pick<App, "access">): Required<Access> {
  return { visibility: "restricted", groups: [], people: [], ...access };
}

/** Even an unpublished draft is a shared change for an admin acting on the owner's behalf. */
export function ownsPrivateDraft(app: Shared, person: Person): boolean {
  const { visibility, groups, people } = sharingOf(app);
  return isOwner(app, person) && visibility !== "workspace" && groups.length + people.length === 0;
}

/**
 * Everyone who can sign in sees a workspace app. A restricted app, the default, is for its groups,
 * its owner, admins, and the people it names (concept/access.md). A scope the person holds never opens one, even where
 * an old file names it.
 */
export function canSee(app: Shared, person: Person): boolean {
  return seesByGroup(app, person) || sharedAs(app, person) !== undefined;
}

/** What the app gives the person by name, or undefined when it doesn't name them. */
function sharedAs(app: Shared, person: Person): SharedPerson["can"] | undefined {
  const key = personKey(person.email);
  return sharingOf(app).people.find(({ email }) => personKey(email) === key)?.can;
}

/** Whether the person sees it without being named: as one of its groups, its owner, or an admin. */
function seesByGroup(app: Shared, person: Person): boolean {
  const { visibility, groups } = sharingOf(app);
  return (
    visibility === "workspace" ||
    person.admin ||
    isOwner(app, person) ||
    groups.some((group) => person.groups.includes(group))
  );
}

/**
 * Whether the person comments on the app: anyone who sees it, unless it is shared with them by
 * name to view alone.
 */
export function canComment(app: Shared, person: Person): boolean {
  const can = sharedAs(app, person);
  return seesByGroup(app, person) || can === "comment" || can === "edit";
}

/** Throws unless the person may comment on the app. */
export function mustComment(app: Titled, person: Person): void {
  if (!canComment(app, person)) {
    throw new CommandError(
      "forbidden",
      `${app.title} is shared with you to view. Ask its owner to let you comment.`,
    );
  }
}

/** Whether the person edits the app's draft, before its lock: by their role, or shared by name to edit. */
function edits(app: Shared, person: Person): boolean {
  const byName = sharedAs(app, person) === "edit";
  if (app.analysis === true) {
    return makesAnalyses(person) && (byName || seesByGroup(app, person));
  }
  return byName || (hasRole(person, "editor") && seesByGroup(app, person));
}

/**
 * Any editor who sees an app through its groups can edit it, and so can anyone it is shared with
 * by name to edit, whatever their role. Once it is locked, only its owner and admins can. Only developers, and editors with
 * the warehouse scope, edit a notebook, since its steps can read the warehouse's own tables, which no access rule covers
 * (concept/notebooks.md#sharing).
 */
export function canEdit(app: Shared, person: Person): boolean {
  return edits(app, person) && (app.locked !== true || person.admin || isOwner(app, person));
}

/**
 * Renaming an app, sharing it, and archiving it also take the editor role, so someone it is only
 * shared with to edit can't pass it on.
 */
function canSet(app: Shared, person: Person): boolean {
  return hasRole(person, "editor") && canEdit(app, person);
}

/**
 * Only an app's owner and admins lock and unlock it. An admin can with any role, since admin is a
 * flag on a person (concept/access.md). An owner needs the editor role, like any other change.
 */
export function canLock(app: Shared, person: Person): boolean {
  return person.admin || (hasRole(person, "editor") && isOwner(app, person));
}

/** Only admins hand an app to another owner, whatever their role. */
export function canSetOwner(person: Person): boolean {
  return person.admin;
}

/** What someone who can't read the warehouse is missing. An admin or a developer can give it. */
const NEEDS = "the developer role, or the warehouse scope, which an admin can give you";

/** Throws unless the person may make, change, and run notebooks. */
export function mustMakeAnalyses(person: Person): void {
  if (!makesAnalyses(person)) {
    throw new CommandError(
      "forbidden",
      hasRole(person, "editor")
        ? `Making a notebook takes ${NEEDS}.`
        : "Making a notebook needs the editor role or higher.",
    );
  }
}

/** Whether the person sees what the app's steps run. In a notebook, that names warehouse tables. */
const readsCode = (app: Shared, person: Person): boolean =>
  app.analysis !== true || readsWarehouse(person);

/** Throws unless the person may copy from the app, which takes the code of its steps along. */
export function mustReadCode(app: Shared, person: Person): void {
  if (!readsCode(app, person)) {
    throw new CommandError("forbidden", `Copying from a notebook takes ${NEEDS}.`);
  }
}

/** The app as the person may read it: a notebook keeps its steps' code from anyone who can't read the warehouse. */
export function withCodeFor(app: App, person: Person): App {
  if (readsCode(app, person) || app.datasets === undefined) {
    return app;
  }
  return {
    ...app,
    datasets: Object.fromEntries(
      Object.entries(app.datasets).map(([name, dataset]) => [
        name,
        dataset.source === "python"
          ? { ...dataset, code: HIDDEN_CODE }
          : dataset.source === "warehouse" || dataset.source === "derived"
            ? { ...dataset, sql: HIDDEN_CODE }
            : dataset,
      ]),
    ),
  };
}

/** What the person may do with the app. An archived app only comes back: nothing else changes. */
export function appCan(app: Shared, person: Person): AppCan {
  const live = app.archived === undefined;
  const set = canSet(app, person);
  return {
    edit: live && canEdit(app, person),
    comment: live && canComment(app, person),
    settings: live && set,
    setVisibility: live && set,
    setOwner: live && canSetOwner(person),
    lock: live && canLock(app, person),
    archive: live && set,
    restore: !live && set,
  };
}

/** An app or a hub, as the open guards judge it. */
export type Titled = Shared & { readonly title: string };

/** Throws unless the person may edit it. An editor who sees it is stopped only by its lock. */
export function mustEdit(item: Titled, person: Person): void {
  if (item.analysis === true) {
    mustMakeAnalyses(person);
  }
  if (!edits(item, person)) {
    throw new CommandError(
      "forbidden",
      hasRole(person, "editor")
        ? `${item.title} isn't shared with you to edit. Ask its owner to let you edit it.`
        : `Changing ${item.title} needs the editor role or higher, or its owner to share it with you to edit.`,
    );
  }
  if (!canEdit(item, person)) {
    throw new CommandError(
      "forbidden",
      `${item.title} is locked, so only its owner and admins can change it.`,
    );
  }
}

/** Throws unless the person may change the app's settings, such as its name and who sees it. */
export function mustSet(item: Titled, person: Person): void {
  mustEdit(item, person);
  if (!canSet(item, person)) {
    throw new CommandError(
      "forbidden",
      `Changing the settings of ${item.title} needs the editor role or higher.`,
    );
  }
}

/** The `access` an app file names, whether or not the rest of it still checks. */
function accessIn(text: string): unknown {
  const value: unknown = parse(text);
  return typeof value === "object" && value !== null && "access" in value
    ? value.access
    : undefined;
}

/**
 * Throws unless the person may restore this version. A version shared with other people than the
 * app is now could show its old content to people who couldn't see it then, so only the app's
 * owner and admins restore one.
 */
export function mustRestore(app: Shared, text: string, person: Person): void {
  if (!Value.Equal(accessIn(text), app.access) && !canLock(app, person)) {
    throw new CommandError(
      "forbidden",
      "That version was shared with different people, so only the app's owner and admins can restore it.",
    );
  }
}
