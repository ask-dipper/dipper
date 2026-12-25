// Who can see and change an app (concept/access.md, concept/edit-lifecycle.md). Every surface gets
// these rules from the command layer, which also tells the page what to offer (AppCan).
import { Value } from "typebox/value";
import { parse } from "yaml";
import { hasRole, type Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import type { App, AppCan } from "@dipper/contracts";

/** The settings of an app that decide who sees and changes it. */
export type Shared = Pick<App, "owner" | "locked" | "archived" | "access" | "notebook">;

function isOwner(app: Shared, person: Person): boolean {
  return app.owner?.toLowerCase() === person.email.toLowerCase();
}

/**
 * Everyone who can sign in sees a workspace app. A restricted app, the default, is for its groups,
 * its owner, and admins (concept/access.md). A scope the person holds never opens one, even where
 * an old file names it. Only developers see a notebook, since one can read the warehouse's own
 * tables, which no access rule covers (concept/notebooks.md#who-can-use-one).
 */
export function canSee(app: Shared, person: Person): boolean {
  if (app.notebook === true && !hasRole(person, "developer")) {
    return false;
  }
  const { visibility = "restricted", groups = [] } = app.access ?? {};
  return (
    visibility === "workspace" ||
    person.admin ||
    isOwner(app, person) ||
    groups.some((group) => person.groups.includes(group))
  );
}

/**
 * Any editor who can see an app can edit it: rename it, set its visibility, archive and restore
 * it. Once it is locked, only its owner and admins can.
 */
export function canEdit(app: Shared, person: Person): boolean {
  return (
    hasRole(person, "editor") &&
    canSee(app, person) &&
    (app.locked !== true || person.admin || isOwner(app, person))
  );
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

/** What the person may do with the app. An archived app only comes back: nothing else changes. */
export function appCan(app: Shared, person: Person): AppCan {
  const live = app.archived === undefined;
  const edit = canEdit(app, person);
  return {
    edit: live && edit,
    setVisibility: live && edit,
    setOwner: live && canSetOwner(person),
    lock: live && canLock(app, person),
    archive: live && edit,
    restore: !live && edit,
  };
}

/** An app or a hub, as the open guards judge it. */
export type Titled = Shared & { readonly title: string };

/** Throws unless the person may edit it. An editor who sees it is stopped only by its lock. */
export function mustEdit(item: Titled, person: Person): void {
  if (!hasRole(person, "editor")) {
    throw new CommandError("forbidden", `Changing ${item.title} needs the editor role or higher.`);
  }
  if (!canEdit(item, person)) {
    throw new CommandError(
      "forbidden",
      `${item.title} is locked, so only its owner and admins can change it.`,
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
