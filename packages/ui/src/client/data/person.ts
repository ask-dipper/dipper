import { listed } from "@dipper/core/browser";
import type { Session } from "../api.ts";

export const ROLE_NAMES: Readonly<Record<NonNullable<Session["role"]>, string>> = {
  viewer: "Viewer",
  editor: "Editor",
  developer: "Developer",
};

/**
 * Who Home greets: the name from the sign-in, or else the first word of the email, such as "Maya"
 * for maya.chen@acme.com. A person picked on a developer's machine has no sign-in name.
 */
export function nameOf(name: string | undefined, email: string | null): string | undefined {
  if (name !== undefined) {
    return name;
  }
  const word = email?.split("@")[0]?.split(/[._+-]/)[0] ?? "";
  return word === "" ? undefined : word.charAt(0).toUpperCase() + word.slice(1);
}

/** Some of the data stack's views and changes are reserved for developers. */
export const isDeveloper = (session: Pick<Session, "role">): boolean =>
  session.role === "developer";

/** Whether the person may open the Data page: cube.list is for developers and admins. */
export const canBrowseData = (session: Pick<Session, "role" | "admin">): boolean =>
  session.admin || isDeveloper(session);

/** How many admins a sentence names before it counts the rest. */
const ADMINS_SHOWN = 3;

/** "maya@acme.com, an admin, can change them.", naming the first few admins and counting the rest. */
export function adminsCan(what: string, admins: readonly string[]): string {
  const [first, second] = admins;
  if (first === undefined) {
    return `Only an admin can ${what}.`;
  }
  if (second === undefined) {
    return `${first}, an admin, can ${what}.`;
  }
  const shown = admins.slice(0, ADMINS_SHOWN);
  const more = admins.length - shown.length;
  return more === 0
    ? `${listed(shown, "or")}, admins, can ${what}.`
    : `${listed([...shown, `${String(more)} more admins`], "or")} can ${what}.`;
}
