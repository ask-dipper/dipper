// Who can see and change an app or a hub (concept/access.md, concept/edit-lifecycle.md). Every
// surface gets these rules from the command layer, which also tells the page what to offer
// (AppCan). A hub has an app's owner, lock, archive, and sharing, so the same rules judge both.
import { hasRole, teamsOf, type Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import type { App, AppCan } from "@dipper/contracts";

/** The settings of an app or a hub that decide who sees and changes it. */
export type Shared = Pick<App, "owner" | "locked" | "archived" | "access">;

function isOwner(app: Shared, person: Person): boolean {
  return app.owner?.toLowerCase() === person.email.toLowerCase();
}

/**
 * Everyone who can sign in sees a workspace app. A restricted app, the default, is for its groups,
 * its owner, and admins (concept/access.md). A scope the person holds never opens one, even where
 * an old file names it.
 */
export function canSee(app: Shared, person: Person): boolean {
  const { visibility = "restricted", groups = [] } = app.access ?? {};
  const teams = teamsOf(person);
  return (
    visibility === "workspace" ||
    person.admin ||
    isOwner(app, person) ||
    groups.some((group) => teams.includes(group))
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
