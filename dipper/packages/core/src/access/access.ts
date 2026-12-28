// People, roles, groups, and scopes from a client repo's access.yaml (concept/access.md). An app
// or hub can be shared with a group. A person holds a scope directly or through a group that
// carries it. Scopes govern sensitive data and never open an app. A routine the workspace owns has
// an entry of its own, with what it may see and do.
import Type, { type Static } from "typebox";
import { Role, type GroupInfo } from "./result.ts";
export type { Role } from "./result.ts";
import { CommandError } from "../errors.ts";
import { parseYaml } from "../parse.ts";
import { isRoutineKey, personKey, routineKey } from "./person.ts";
import { latestParsed } from "../repo/parsed-files.ts";
import { SubjectId, type SubjectEntry } from "../repo/subject.ts";

const ROLE_RANK: Readonly<Record<Role, number>> = { viewer: 0, editor: 1, developer: 2 };

/** The group every client has. `everyone` holds every person and needs no listing. */
export const EVERYONE = "everyone";

/** Dipper's own group in Cube, which no person can have. Only it sees the coverage cube. */
export const DIPPER_GROUP = "dipper";

/** The scope that lets someone who isn't a developer read the warehouse's own tables. */
export const WAREHOUSE = "warehouse";

/** The scopes every client has and their descriptions unless access.yaml supplies its own. */
const BUILT_IN_SCOPES = new Map([
  ["pii", "Customer names and emails"],
  [WAREHOUSE, "Every warehouse table, with customer details and numbers that metrics hide"],
]);

function isBuiltInScope(name: string): boolean {
  return BUILT_IN_SCOPES.has(name);
}

/** Groups and scopes share a namespace. A reserved name has the same kind in every command. */
export function builtInKind(name: string): "group" | "scope" | undefined {
  if (name === EVERYONE || name === DIPPER_GROUP) {
    return "group";
  }
  return isBuiltInScope(name) ? "scope" : undefined;
}

const AccessFile = Type.Object(
  {
    workspaceId: Type.Optional(SubjectId),
    people: Type.Array(
      Type.Object(
        {
          id: Type.Optional(SubjectId),
          email: Type.String({ minLength: 3 }),
          role: Role,
          admin: Type.Optional(Type.Boolean()),
          support: Type.Optional(Type.Boolean()),
          groups: Type.Optional(Type.Array(Type.String())),
          scopes: Type.Optional(Type.Array(Type.String())),
        },
        { additionalProperties: false },
      ),
    ),
    routines: Type.Optional(
      Type.Array(
        Type.Object(
          {
            /** The routine's own ID, which notes it writes keep as their author too. */
            id: SubjectId,
            name: Type.String({ minLength: 1 }),
            role: Role,
            groups: Type.Optional(Type.Array(Type.String())),
            scopes: Type.Optional(Type.Array(Type.String())),
          },
          { additionalProperties: false },
        ),
      ),
    ),
    groups: Type.Optional(
      Type.Record(
        Type.String(),
        Type.Union([
          Type.String(),
          Type.Object(
            {
              id: Type.Optional(SubjectId),
              about: Type.Optional(Type.String()),
              scopes: Type.Optional(Type.Array(Type.String())),
            },
            { additionalProperties: false },
          ),
        ]),
      ),
    ),
    scopes: Type.Optional(Type.Record(Type.String(), Type.String())),
  },
  { additionalProperties: false },
);

/** A support account can have any role, but can never be an admin. */
type AccountFlags =
  | { readonly support: true; readonly admin: false }
  | { readonly support: false; readonly admin: boolean };

export type Person = AccountFlags & {
  readonly email: string;
  readonly role: Role;
  /** Groups the person belongs to, including everyone. Membership can open an app or hub. */
  readonly groups: readonly string[];
  /** All scopes the person holds, directly or through a group. None when left out. */
  readonly scopes?: readonly string[];
  /** The scopes access.yaml gives the person directly, not through a group. None when left out. */
  readonly ownScopes?: readonly string[];
  /** The routine's name, when this is one the workspace owns and no person. Its email is its key. */
  readonly routine?: string;
};

/** Cube policies, events and skills can name either a group or a scope. */
export function policyNamesOf({ groups, scopes }: Pick<Person, "groups" | "scopes">): string[] {
  return [...groups, ...(scopes ?? [])];
}

/** True when the person's role is the needed role or a higher one. */
export function hasRole(person: Person, needed: Role): boolean {
  return ROLE_RANK[person.role] >= ROLE_RANK[needed];
}

/** Whether the person builds: a developer, or Dipper's support account. */
export function builds(person: Person): boolean {
  return hasRole(person, "developer") || person.support;
}

/**
 * Whether the person reads the warehouse's own tables, which no access policy or personal-data flag
 * covers: a developer, who can already build a model on any of them, or anyone with the warehouse
 * scope (concept/access.md#warehouse-access).
 */
export function readsWarehouse(person: Person): boolean {
  return hasRole(person, "developer") || person.scopes?.includes(WAREHOUSE) === true;
}

/** Whether the person makes analyses: apps, so an editor, whose steps can read the warehouse. */
export function makesAnalyses(person: Person): boolean {
  return hasRole(person, "editor") && readsWarehouse(person);
}

type File = Static<typeof AccessFile>;

/** What the file's groups and scopes are. */
interface Declared {
  /** Each group the file declares, with what it is for and the scopes it carries. */
  readonly groups: ReadonlyMap<string, { readonly about?: string; readonly scopes: string[] }>;
  /** Each scope, built-in ones first, with what it is for. */
  readonly scopes: ReadonlyMap<string, string>;
}

/** The file's groups and scopes, built-in scopes included. */
function declaredIn(file: File): Declared {
  const scopes = new Map(BUILT_IN_SCOPES);
  const groups = new Map<string, { about?: string; scopes: string[] }>();
  for (const [name, value] of Object.entries(file.groups ?? {})) {
    const { about, scopes: carried = [] } = typeof value === "string" ? { about: value } : value;
    groups.set(name, { ...(about === undefined ? {} : { about }), scopes: carried });
  }
  for (const [name, about] of Object.entries(file.scopes ?? {})) {
    scopes.set(name, about);
  }
  return { groups, scopes };
}

/** Throws if a name is declared as Dipper's own group, as both a group and a scope, or as everyone. */
function checkNames(file: File, { groups, scopes }: Declared): void {
  const named = [...Object.keys(file.groups ?? {}), ...Object.keys(file.scopes ?? {})];
  if (named.includes(DIPPER_GROUP)) {
    throw new Error(
      `access.yaml can't declare the ${DIPPER_GROUP} group. Dipper reads its own tables in Cube as it.`,
    );
  }
  if (Object.hasOwn(file.scopes ?? {}, EVERYONE)) {
    throw new Error(
      "access.yaml can't declare everyone as a scope. It is the group everyone is in.",
    );
  }
  // Files written before scopes described pii among the groups.
  const builtIn = [...groups.keys()].filter(isBuiltInScope);
  if (builtIn.length > 0) {
    throw new Error(
      `access.yaml describes ${builtIn.join(", ")} under groups. It is a scope: describe it under scopes.`,
    );
  }
  const both = [...groups.keys()].filter((name) => scopes.has(name));
  if (both.length > 0) {
    throw new Error(`access.yaml declares ${both.join(", ")} as both a group and a scope.`);
  }
  for (const [name, group] of groups) {
    const unknown = group.scopes.filter((scope) => !scopes.has(scope));
    if (unknown.length > 0) {
      throw new Error(
        `access.yaml gives the group ${name} scopes it doesn't declare: ${unknown.join(", ")}.`,
      );
    }
  }
}

/** Checks each person in file order, refusing duplicate emails regardless of case. */
function peopleOf(file: File, declared: Declared): Person[] {
  const seen = new Set<string>();
  return file.people.map((entry) => {
    const email = entry.email.toLowerCase();
    if (seen.has(email)) {
      throw new Error(`access.yaml lists ${email} more than once.`);
    }
    seen.add(email);
    return personOf(entry, declared);
  });
}

function accountFlags(entry: File["people"][number]): AccountFlags {
  if (entry.support !== true) {
    return { admin: entry.admin ?? false, support: false };
  }
  if (entry.admin === true) {
    throw new Error(
      `access.yaml makes the support account ${entry.email} an admin. A support account can't be an admin.`,
    );
  }
  return { admin: false, support: true };
}

/** What an entry says its person or routine holds. */
interface Holds {
  readonly email: string;
  readonly groups?: string[];
  readonly scopes?: string[];
}

/** The entry's groups and direct scopes, checked against the file's declarations. */
function heldBy(entry: Holds, declared: Declared) {
  const groups = entry.groups ?? [];
  const own = [...new Set(entry.scopes ?? [])];
  const unknown = groups.filter((group) => group !== EVERYONE && !declared.groups.has(group));
  if (unknown.length > 0) {
    const scopes = unknown.filter((name) => declared.scopes.has(name));
    throw new Error(
      scopes.length > 0
        ? `access.yaml lists ${scopes.join(", ")} among ${entry.email}'s groups. ${scopes.length === 1 ? "It is a scope" : "They are scopes"}: list ${scopes.length === 1 ? "it" : "them"} under scopes.`
        : `access.yaml gives ${entry.email} groups it doesn't declare: ${unknown.join(", ")}.`,
    );
  }
  const strange = own.filter((scope) => !declared.scopes.has(scope));
  if (strange.length > 0) {
    throw new Error(
      `access.yaml gives ${entry.email} scopes it doesn't declare: ${strange.join(", ")}.`,
    );
  }
  return { groups, own };
}

/** A group as access.yaml declares it: what it is for, and the scopes its people get. */
interface DeclaredGroup extends GroupInfo {
  /** The scopes everyone in the group holds. None for `everyone`. */
  readonly scopes: readonly string[];
}

/** The people, groups, and scopes in access.yaml, checked. */
export interface Access {
  /** Every person, in the file's order. */
  readonly people: readonly Person[];
  /** Every routine the workspace owns, in the file's order. No list of people has them. */
  readonly routines: readonly Person[];
  /** `everyone`, then every group the file declares, each with its description. */
  readonly groups: readonly DeclaredGroup[];
  /** Every scope, built-in ones first, each with its description. */
  readonly scopes: readonly GroupInfo[];
}

const described = (name: string, description: string | undefined): GroupInfo =>
  description === undefined ? { name } : { name, description };

function personOf(entry: File["people"][number], declared: Declared): Person {
  return { email: entry.email, role: entry.role, ...accountFlags(entry), ...held(entry, declared) };
}

/** The routines the workspace owns, which are never admins. */
function routinesOf({ routines = [] }: File, declared: Declared): Person[] {
  const ids = new Set(routines.map(({ id }) => id));
  if (ids.size < routines.length) {
    throw new Error("access.yaml lists a routine more than once.");
  }
  return routines.map(({ id, name, role, ...holds }) => {
    const email = routineKey(id);
    const flags = { admin: false, support: false } as const;
    return { email, routine: name, role, ...flags, ...held({ email, ...holds }, declared) };
  });
}

/** Everything the entry gives, `everyone` and what its groups carry included. */
function held(entry: Holds, declared: Declared) {
  const { groups, own } = heldBy(entry, declared);
  const carried = groups.flatMap((group) => declared.groups.get(group)?.scopes ?? []);
  return {
    groups: [...new Set([EVERYONE, ...groups])],
    scopes: [...new Set([...own, ...carried])],
    ownScopes: own,
  };
}

/** Parses and checks the text of access.yaml once. Throws if the file is invalid. */
export function parseAccess(accessYaml: string): Access {
  return checkedAccess(accessYaml).access;
}

/** Keep stored identities separate from the people and groups returned to callers. */
export function checkedAccess(accessYaml: string): { file: File; access: Access } {
  const file = parseYaml(AccessFile, accessYaml, "access.yaml");
  const declared = declaredIn(file);
  checkNames(file, declared);
  const access: Access = {
    people: peopleOf(file, declared),
    routines: routinesOf(file, declared),
    groups: [
      { name: EVERYONE, scopes: [] },
      ...[...declared.groups].map(([name, { about, scopes }]) => ({
        ...described(name, about),
        scopes,
      })),
    ],
    scopes: [...declared.scopes].map(([name, about]) => described(name, about)),
  };
  return { file, access };
}

// Only lookups reuse the parsed file. Edits call parseAccess directly. The permission checks
// run for the person and the exact text read for this request.
const currentFile = latestParsed(checkedAccess);
const currentAccess = (text: string) => currentFile(text).access;

/** The workspace named by this version of access.yaml, if it has been initialized. */
export function workspaceIdIn(text: string): string | undefined {
  return currentFile(text).file.workspaceId;
}

/** An uninitialized workspace still has legacy recents. A collision must show no history. */
function principalIdOf({ people, routines = [] }: File, person: Person): string | null | undefined {
  if (person.routine !== undefined) {
    return routines.find(({ id }) => routineKey(id) === person.email)?.id;
  }
  const id = people.find((entry) => entry.email === person.email)?.id;
  if (id === undefined) {
    return undefined;
  }
  return people.filter((entry) => entry.id === id).length === 1 ? id : null;
}

/** For whole-model reads only. Dipper sees every group and scope, including its own group. */
export function modelAccess(accessYaml: string): Required<Pick<Person, "groups" | "scopes">> {
  const { groups, scopes } = currentAccess(accessYaml);
  return {
    groups: [...groups.map(({ name }) => name), DIPPER_GROUP],
    scopes: scopes.map(({ name }) => name),
  };
}

/**
 * Every name Cube can get for a person: `everyone`, the scopes, then the groups. A cube's access
 * policy, an event, and a skill can name any of them. Throws if the file is invalid.
 */
export function listGroups(accessYaml: string): string[] {
  return groupNames(currentAccess(accessYaml));
}

function groupNames({ groups, scopes }: Access): string[] {
  const [everyone, ...others] = groups.map((group) => group.name);
  return [
    ...(everyone === undefined ? [] : [everyone]),
    ...scopes.map(({ name }) => name),
    ...others,
  ];
}

/** Every name Cube can get for a person, with which are scopes and the scopes each group carries. */
export interface AccessNames {
  readonly groups: readonly string[];
  readonly scopes: readonly string[];
  readonly carried: ReadonlyMap<string, readonly string[]>;
}

/** The names in the text of access.yaml, built-in scopes first. Throws if the file is invalid. */
export function accessNames(accessYaml: string): AccessNames {
  const access = currentAccess(accessYaml);
  return {
    groups: groupNames(access),
    scopes: access.scopes.map((scope) => scope.name),
    carried: new Map(access.groups.map((group) => [group.name, [...group.scopes]])),
  };
}

/**
 * The groups an app or hub can name, each with its description. `everyone` is left out, since a
 * workspace app is the one everyone sees, and so are scopes, which never open an app. Throws if
 * the file is invalid.
 */
export function describeGroups(accessYaml: string): GroupInfo[] {
  return currentAccess(accessYaml)
    .groups.filter((group) => group.name !== EVERYONE)
    .map(({ name, description }) => described(name, description));
}

/** Every person's email, in the file's order. Throws if the file is invalid. */
export function listPeople(accessYaml: string): string[] {
  return currentAccess(accessYaml).people.map((person) => person.email);
}

/** Everyone and everything the file gives access to: each person's email, then each routine's key. */
export function listHolders(accessYaml: string): string[] {
  const { people, routines } = currentAccess(accessYaml);
  return [...people, ...routines].map(({ email }) => email);
}

/**
 * Finds a person in the text of access.yaml, matching the email in any case. Throws if the file
 * is invalid, or a forbidden CommandError if it doesn't list the person: only listed people can
 * use Dipper.
 */
export function findPerson(accessYaml: string, email: string): Person {
  return personIn(currentAccess(accessYaml), email);
}

/** Keep hidden records for ambiguity checks. Only a subject lookup needs this list. */
function accessSubjects(file: File, person: Person): SubjectEntry[] {
  const entries: SubjectEntry[] = [
    { kind: "workspace", name: "workspace", id: file.workspaceId, visible: true },
    { kind: "group", name: EVERYONE, id: file.workspaceId, visible: true },
  ];
  for (const [name, group] of Object.entries(file.groups ?? {})) {
    if (name !== EVERYONE) {
      entries.push({
        kind: "group",
        name,
        id: typeof group === "string" ? undefined : group.id,
        visible: person.admin || person.groups.includes(name),
      });
    }
  }
  for (const { id, email, support } of file.people) {
    entries.push({
      kind: "person",
      name: email,
      id,
      visible:
        support !== true && (person.admin || person.email.toLowerCase() === email.toLowerCase()),
    });
  }
  return entries;
}

/**
 * Look up the person, or the routine the workspace owns, and both of their stored IDs in the same
 * version of access.yaml.
 */
export function identityIn(
  text: string,
  email: string,
): {
  readonly person: Person;
  readonly principalId: string | null | undefined;
  readonly workspaceId: string | undefined;
  readonly subjects: () => SubjectEntry[];
} {
  const { access, file } = currentFile(text);
  const person = isRoutineKey(personKey(email))
    ? routineIn(access, email)
    : personIn(access, email);
  return {
    person,
    principalId: principalIdOf(file, person),
    workspaceId: file.workspaceId,
    subjects: () => accessSubjects(file, person),
  };
}

/** The routine with this key. Throws forbidden once access.yaml no longer lists it. */
export function routineIn({ routines }: Pick<Access, "routines">, key: string): Person {
  const routine = routines.find(({ email }) => email === personKey(key));
  if (routine === undefined) {
    throw new CommandError("forbidden", "This routine isn't listed in access.yaml any more.");
  }
  return structuredClone(routine);
}

function personIn(access: Access, email: string): Person {
  const lower = email.toLowerCase();
  const person = access.people.find((listed) => listed.email.toLowerCase() === lower);
  if (person === undefined) {
    throw new CommandError(
      "forbidden",
      `${email} isn't listed in access.yaml, so they can't use Dipper.`,
    );
  }
  return structuredClone(person);
}
