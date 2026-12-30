import { listed } from "@dipper/core/browser";
import type { Session } from "../api.ts";

export const ROLE_NAMES: Readonly<Record<NonNullable<Session["role"]>, string>> = {
  viewer: "Viewer",
  editor: "Editor",
  developer: "Developer",
};

/** The roles, least first, and what each may do. */
export const ROLES: readonly {
  readonly value: NonNullable<Session["role"]>;
  readonly about: string;
}[] = [
  { value: "viewer", about: "Opens apps and asks questions" },
  { value: "editor", about: "Also makes and changes apps" },
  { value: "developer", about: "Also builds the data and metrics" },
];

/**
 * The name from the sign-in, or else the first word of the email, such as "Maya"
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

/** Whether the person manages keys to other tools: developers, and admins whatever their role. */
export const managesKeys = (session: Pick<Session, "role" | "admin">): boolean =>
  session.admin || isDeveloper(session);

/**
 * Whether the person may read the warehouse's own tables: developers, and whoever holds the
 * warehouse scope, which the session lists with their groups.
 */
export const readsWarehouse = (session: Pick<Session, "role" | "groups">): boolean =>
  isDeveloper(session) || session.groups.includes("warehouse");

/** Whether the person may make apps: editors and developers. */
export const makesApps = (session: Pick<Session, "role">): boolean =>
  session.role !== null && session.role !== "viewer";

/** Whether the person may make a notebook: an editor who reads the warehouse. */
export const makesAnalyses = (session: Pick<Session, "role" | "groups">): boolean =>
  makesApps(session) && readsWarehouse(session);

/** Whether the person may open the Data page, as cube.list says who may. */
export const canBrowseData = (session: Pick<Session, "role" | "admin" | "groups">): boolean =>
  session.admin || readsWarehouse(session);

/** How many admins a sentence names before it counts the rest. */
const NAMED = 3;

/**
 * Who can do what only an admin can, such as "An admin can turn it on: maya@acme.com or
 * lee@acme.com." A long list names the first few and counts the others.
 */
export function adminsCan(what: string, admins: readonly string[]): string {
  const can = `An admin can ${what}`;
  if (admins.length === 0) {
    return `${can}.`;
  }
  const rest = admins.length - NAMED;
  const names = rest > 1 ? [...admins.slice(0, NAMED), `${String(rest)} others`] : admins;
  return `${can}: ${listed(names, "or")}.`;
}
