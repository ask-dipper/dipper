// People, roles, groups, and scopes from a client repo's access.yaml (concept/access.md). A group
// is a team, which an app or hub is shared with. A scope is a kind of sensitive data: a person
// holds one directly or through a group that carries it, and it never opens an app.
import Type, { type Static } from "typebox";
import { Role, type GroupInfo } from "./result.ts";
export type { Role } from "./result.ts";
import { CommandError } from "../errors.ts";
import { parseYaml } from "../parse.ts";
import { latestParsed } from "../repo/parsed-files.ts";

const ROLE_RANK: Readonly<Record<Role, number>> = { viewer: 0, editor: 1, developer: 2 };

/** The group every client has. `everyone` holds every person and needs no listing. */
const EVERYONE = "everyone";
/** The scopes every client has. */
const BUILT_IN_SCOPES: readonly string[] = ["pii", "lake"];
/** True for a name every client has: the everyone group, and the pii and lake scopes. */
export function isBuiltInGroup(name: string): boolean {
  return name === EVERYONE || BUILT_IN_SCOPES.includes(name);
}
/** True for a scope every client has: pii and lake. */
export function isBuiltInScope(name: string): boolean {
  return BUILT_IN_SCOPES.includes(name);
}

/** Dipper's own group in Cube, which no person can have. Only it sees the coverage cube. */
export const DIPPER_GROUP = "dipper";

const AccessFile = Type.Object(
  {
    people: Type.Array(
      Type.Object(
        {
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
    groups: Type.Optional(
      Type.Record(
        Type.String(),
        Type.Union([
          Type.String(),
          Type.Object(
            {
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

export interface Person {
  readonly email: string;
  readonly role: Role;
  readonly admin: boolean;
  /** True for Dipper's own support account, the only one that may file feedback to Dipper. */
  readonly support: boolean;
  /**
   * Every name the person holds, as Cube gets them: `everyone`, their groups, and their scopes,
   * held directly or through a group.
   */
  readonly groups: readonly string[];
  /** The names in `groups` that are scopes, which never open an app or a hub. None when left out. */
  readonly scopes?: readonly string[];
  /** The scopes access.yaml gives the person directly, not through a group. None when left out. */
  readonly ownScopes?: readonly string[];
}

/** The person's groups without their scopes: the names that open an app or a hub. */
export function teamsOf(person: Person): string[] {
  const scopes = person.scopes ?? [];
  return person.groups.filter((group) => !scopes.includes(group));
}

/** True when the person's role is the needed role or a higher one. */
export function hasRole(person: Person, needed: Role): boolean {
  return ROLE_RANK[person.role] >= ROLE_RANK[needed];
}

/** What the built-in scopes are for, unless access.yaml says otherwise. */
const BUILT_IN_DESCRIPTIONS: Readonly<Record<string, string>> = {
  pii: "Customer names and emails",
  lake: "Raw, staging, and mart tables in the sandbox",
};

type File = Static<typeof AccessFile>;

/** What the file's groups and scopes are. */
interface Declared {
  /** Each group the file declares, with what it is for and the scopes it carries. */
  readonly groups: ReadonlyMap<string, { readonly about?: string; readonly scopes: string[] }>;
  /** Each scope, built-in ones first, with what it is for. */
  readonly scopes: ReadonlyMap<string, string | undefined>;
}

/** The file's groups and scopes, built-in scopes included. */
function declaredIn(file: File): Declared {
  const scopes = new Map<string, string | undefined>(
    BUILT_IN_SCOPES.map((name) => [name, BUILT_IN_DESCRIPTIONS[name]]),
  );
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
  // Files written before scopes described pii and lake among the groups.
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

/** A person's groups and the scopes the file gives them directly. */
function heldBy(entry: File["people"][number]) {
  return { groups: entry.groups ?? [], own: [...new Set(entry.scopes ?? [])] };
}

/**
 * Throws if the file lists a person twice, gives someone a group or a scope it doesn't declare,
 * makes a support account an admin, or declares a name it can't.
 */
function checkFile(file: File, declared: Declared): void {
  checkNames(file, declared);
  const seen = new Set<string>();
  for (const entry of file.people) {
    const email = entry.email.toLowerCase();
    if (seen.has(email)) {
      throw new Error(`access.yaml lists ${email} more than once.`);
    }
    seen.add(email);
    if (entry.support === true && entry.admin === true) {
      throw new Error(
        `access.yaml makes the support account ${entry.email} an admin. A support account can't be an admin.`,
      );
    }
    checkHeld(entry, declared);
  }
}

/** Throws if the person has a group or a scope the file doesn't declare. */
function checkHeld(entry: File["people"][number], declared: Declared): void {
  const { groups, own } = heldBy(entry);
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
  /** The emails of Dipper's support accounts, in the file's order. */
  readonly support: readonly string[];
  /** `everyone`, then every group the file declares, each with its description. */
  readonly groups: readonly DeclaredGroup[];
  /** Every scope, built-in ones first, each with its description. */
  readonly scopes: readonly GroupInfo[];
}

const described = (name: string, description: string | undefined): GroupInfo =>
  description === undefined ? { name } : { name, description };

function personOf(entry: File["people"][number], declared: Declared): Person {
  const { groups, own } = heldBy(entry);
  const carried = groups.flatMap((group) => declared.groups.get(group)?.scopes ?? []);
  const scopes = [...new Set([...own, ...carried])];
  return {
    email: entry.email,
    role: entry.role,
    admin: entry.admin ?? false,
    support: entry.support ?? false,
    groups: [...new Set([EVERYONE, ...groups, ...scopes])],
    scopes,
    ownScopes: own,
  };
}

/** Parses and checks the text of access.yaml once. Throws if the file is invalid. */
export function parseAccess(accessYaml: string): Access {
  const file = parseYaml(AccessFile, accessYaml, "access.yaml");
  const declared = declaredIn(file);
  checkFile(file, declared);
  const people = file.people.map((entry) => personOf(entry, declared));
  return {
    people,
    support: people.filter((person) => person.support).map((person) => person.email),
    groups: [
      { name: EVERYONE, scopes: [] },
      ...[...declared.groups].map(([name, { about, scopes }]) => ({
        ...described(name, about),
        scopes,
      })),
    ],
    scopes: [...declared.scopes].map(([name, about]) => described(name, about)),
  };
}

// Only lookups reuse the parsed file. Edits call parseAccess directly. The permission checks
// run for the person and the exact text read for this request.
const currentAccess = latestParsed(parseAccess);

/**
 * Every name Cube can get for a person: `everyone`, the scopes, then the groups. A cube's access
 * policy, an event, and a skill can name any of them. Throws if the file is invalid.
 */
export function listGroups(accessYaml: string): string[] {
  return groupNames(currentAccess(accessYaml));
}

function groupNames({ groups, scopes }: Access): string[] {
  const [everyone, ...teams] = groups.map((group) => group.name);
  return [
    ...(everyone === undefined ? [] : [everyone]),
    ...scopes.map(({ name }) => name),
    ...teams,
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

/**
 * Finds a person in the text of access.yaml, matching the email in any case. Throws if the file
 * is invalid, or a forbidden CommandError if it doesn't list the person: only listed people can
 * use Dipper.
 */
export function findPerson(accessYaml: string, email: string): Person {
  const lower = email.toLowerCase();
  const person = currentAccess(accessYaml).people.find(
    (listed) => listed.email.toLowerCase() === lower,
  );
  if (person === undefined) {
    throw new CommandError(
      "forbidden",
      `${email} isn't listed in access.yaml, so they can't use Dipper.`,
    );
  }
  return structuredClone(person);
}
