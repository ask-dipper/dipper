// Changes to access.yaml's text (concept/access.md#changing-people-and-groups): a group or a scope
// added or described, people put in or taken out of a group, a scope given or taken, and a person
// added, changed, or removed. The
// `yaml` package's Document keeps the file's comments and every other line as they were. Each
// change is checked by parsing the new text, so a change never leaves a file Dipper refuses.
import type { YAMLSeq } from "yaml";
import { isMap, isScalar, isSeq, parseDocument, visit, YAMLMap, type Document } from "yaml";
import { checkedAccess, EVERYONE, parseAccess, type Role } from "./access.ts";
import { newSubjectId } from "../repo/subject.ts";
import { CommandError } from "../errors.ts";
import { printYaml } from "../repo/yaml-print.ts";

/** A person as access.yaml lists them, by the email it spells. */
export interface NewPerson {
  readonly email: string;
  readonly role: Role;
  readonly admin?: boolean;
  readonly groups?: readonly string[];
  readonly scopes?: readonly string[];
}

/** Whom a scope is given to or taken from: people by email, and groups, which carry it. */
export interface ScopeHolders {
  readonly people?: readonly string[];
  readonly groups?: readonly string[];
}

/** What a change to a person sets: their role, their admin flag, or both. */
export interface PersonChange {
  readonly role?: Role;
  readonly admin?: boolean;
}

/**
 * Refuses to edit access.yaml when its entries share values. Changing a list someone else's entry
 * uses too would change what both of them have, or nothing at all.
 */
export function refuseSharedValues(text: string): void {
  const refuse = () => {
    throw new CommandError(
      "invalid_file",
      "access.yaml uses YAML anchors or aliases (&, * or <<:), so Dipper can't change it safely. Nothing changed. Write each list out in full, then try again.",
    );
  };
  visit(parseDocument(text), {
    Alias: refuse,
    Pair: (_key, { key }) => (isScalar(key) && key.source === "<<" ? refuse() : undefined),
    Value: (_key, { anchor }) => (anchor === undefined ? undefined : refuse()),
  });
}

function documentOf(text: string): Document {
  const doc = parseDocument(text);
  mapOf(doc);
  return doc;
}

/** The new text, once access.yaml takes it. */
function printed(doc: Document): string {
  const text = printYaml(doc);
  try {
    parseAccess(text);
  } catch (error) {
    if (error instanceof Error) {
      throw new CommandError("invalid_input", error.message);
    }
    throw error;
  }
  return text;
}

function mapOf(doc: Document): YAMLMap {
  const { contents } = doc;
  if (!isMap(contents)) {
    throw new CommandError("invalid_file", "access.yaml isn't a map of people and groups.");
  }
  return contents;
}

function peopleOf(doc: Document): YAMLSeq {
  const people = mapOf(doc).get("people", true);
  if (!isSeq(people)) {
    throw new CommandError("invalid_file", "access.yaml's people aren't a list.");
  }
  return people;
}

/** The groups or scopes map, made when the file has none. */
function mapUnder(doc: Document, key: "groups" | "scopes"): YAMLMap {
  const root = mapOf(doc);
  const map = root.get(key, true);
  if (isMap(map)) {
    return map;
  }
  // `groups:` with nothing after it reads as a null scalar, and is made like no groups at all.
  if (map !== undefined && !(isScalar(map) && map.value === null)) {
    throw new CommandError("invalid_file", `access.yaml's ${key} aren't a map of descriptions.`);
  }
  const made = new YAMLMap();
  root.set(key, made);
  return made;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The person's entry, matching the email in any case. Throws not_found when the file lacks it. */
function entryOf(doc: Document, email: string): YAMLMap {
  const entry = peopleOf(doc).items.find(
    (item) =>
      isMap(item) &&
      typeof item.get("email") === "string" &&
      same(String(item.get("email")), email),
  );
  if (!isMap(entry)) {
    throw new CommandError("not_found", `${email} isn't listed in access.yaml.`);
  }
  return entry;
}

/** The entry's list under `key`, made on one line when it has none. */
function listOf(doc: Document, entry: YAMLMap, key: "groups" | "scopes"): YAMLSeq {
  const list = entry.get(key, true);
  if (isSeq(list)) {
    return list;
  }
  const made = doc.createNode([]);
  made.flow = true;
  entry.set(key, made);
  return made;
}

/** The names in the entry's list under `key`, or none when it has no such list. */
function namesUnder(entry: YAMLMap, key: "groups" | "scopes"): string[] {
  const list = entry.get(key, true);
  return isSeq(list)
    ? list.items.map((item) => (isScalar(item) ? String(item.value) : String(item)))
    : [];
}

/** Puts the name in the entry's list under `key`, unless it is there already. */
function addName(doc: Document, entry: YAMLMap, key: "groups" | "scopes", name: string): void {
  if (!namesUnder(entry, key).includes(name)) {
    listOf(doc, entry, key).add(doc.createNode(name));
  }
}

/** Takes the name out of the entry's list under `key`, and the key with it when nothing is left. */
function dropFrom(entry: YAMLMap, key: "groups" | "scopes", name: string): void {
  const list = entry.get(key, true);
  if (!isSeq(list)) {
    return;
  }
  list.items = list.items.filter((item) => !isScalar(item) || item.value !== name);
  if (list.items.length === 0) {
    entry.delete(key);
  }
}

/**
 * The group's own map, with what it is for under `about`. A group written as one line of
 * description becomes a map, so it can carry scopes.
 */
function groupMapOf(doc: Document, group: string): YAMLMap {
  const groups = mapUnder(doc, "groups");
  const value = groups.get(group, true);
  if (isMap(value)) {
    return value;
  }
  if (value === undefined) {
    throw new CommandError("not_found", `access.yaml has no group ${group}.`);
  }
  if (!isScalar(value)) {
    throw new CommandError("invalid_file", "The group needs its own entry in access.yaml.");
  }
  const made = doc.createNode(value.value !== null ? { about: value.value } : {});
  made.comment = value.comment ?? null;
  made.commentBefore = value.commentBefore ?? null;
  made.flow = true;
  groups.set(group, made);
  return made;
}

function fillPersonIds(doc: Document): boolean {
  let changed = false;
  for (const person of peopleOf(doc).items) {
    if (!isMap(person)) {
      throw new CommandError("invalid_file", "Each person needs their own entry in access.yaml.");
    }
    if (!person.has("id")) {
      person.set("id", newSubjectId());
      changed = true;
    }
  }
  return changed;
}

/** Fill only missing identities, and leave an already prepared file byte-for-byte alone. */
export function withAccessIds(text: string): string {
  const { file } = checkedAccess(text);
  const doc = documentOf(text);
  let changed = fillPersonIds(doc);
  if (file.workspaceId === undefined) {
    mapOf(doc).set("workspaceId", newSubjectId());
    changed = true;
  }
  for (const [name, group] of Object.entries(file.groups ?? {})) {
    if (name !== EVERYONE && (typeof group === "string" || group.id === undefined)) {
      groupMapOf(doc, name).set("id", newSubjectId());
      changed = true;
    }
  }
  return changed ? printed(doc) : text;
}

/** The text with a new group, after the others, and its first people. */
export function addGroup(
  text: string,
  group: string,
  description: string,
  people: readonly string[] = [],
): string {
  const doc = documentOf(text);
  const groups = mapUnder(doc, "groups");
  if (groups.has(group)) {
    throw new CommandError("conflict", `access.yaml already has the group ${group}.`);
  }
  const node = doc.createNode({ about: description, id: newSubjectId() });
  node.flow = true;
  groups.set(group, node);
  addTo(doc, group, people);
  return printed(doc);
}

/** The text with the group's description changed. Throws not_found when the file lacks it. */
export function describeGroup(text: string, group: string, description: string): string {
  const doc = documentOf(text);
  const groups = mapUnder(doc, "groups");
  if (!groups.has(group)) {
    throw new CommandError("not_found", `access.yaml has no group ${group} to describe.`);
  }
  const value = groups.get(group, true);
  if (isMap(value)) {
    value.set("about", description);
  } else {
    groups.set(group, description);
  }
  return printed(doc);
}

/** The text with a new scope, after the others, held by the people and carried by the groups. */
export function addScope(
  text: string,
  scope: string,
  description: string,
  holders: ScopeHolders = {},
): string {
  const doc = documentOf(text);
  const scopes = mapUnder(doc, "scopes");
  if (scopes.has(scope)) {
    throw new CommandError("conflict", `access.yaml already has the scope ${scope}.`);
  }
  scopes.set(scope, description);
  give(doc, scope, holders);
  return printed(doc);
}

/** The text with the scope's description changed, built-in scopes included. */
export function describeScope(text: string, scope: string, description: string): string {
  const doc = documentOf(text);
  mapUnder(doc, "scopes").set(scope, description);
  return printed(doc);
}

function give(doc: Document, scope: string, { people = [], groups = [] }: ScopeHolders): void {
  for (const email of people) {
    addName(doc, entryOf(doc, email), "scopes", scope);
  }
  for (const group of groups) {
    addName(doc, groupMapOf(doc, group), "scopes", scope);
  }
}

/** The text with the scope given to the people and carried by the groups. */
export function giveScope(text: string, scope: string, holders: ScopeHolders): string {
  const doc = documentOf(text);
  give(doc, scope, holders);
  return printed(doc);
}

/** The text with the scope taken from the people and no longer carried by the groups. */
export function takeScope(
  text: string,
  scope: string,
  { people = [], groups = [] }: ScopeHolders,
): string {
  const doc = documentOf(text);
  for (const email of people) {
    dropFrom(entryOf(doc, email), "scopes", scope);
  }
  for (const group of groups) {
    const value = mapUnder(doc, "groups").get(group, true);
    if (isMap(value)) {
      dropFrom(value, "scopes", scope);
    }
  }
  return printed(doc);
}

function addTo(doc: Document, group: string, people: readonly string[]): void {
  for (const email of people) {
    addName(doc, entryOf(doc, email), "groups", group);
  }
}

/** The text with the people in the group. Someone already in it stays as they are. */
export function addPeople(text: string, group: string, people: readonly string[]): string {
  const doc = documentOf(text);
  addTo(doc, group, people);
  return printed(doc);
}

/** The text with the people out of the group. Someone not in it stays as they are. */
export function removePeople(text: string, group: string, people: readonly string[]): string {
  const doc = documentOf(text);
  for (const email of people) {
    // A person in no group is left with no groups key, as the file writes them.
    dropFrom(entryOf(doc, email), "groups", group);
  }
  return printed(doc);
}

/** The text with the person listed last. */
export function addPerson(text: string, person: NewPerson): string {
  const doc = documentOf(text);
  const people = peopleOf(doc);
  const listed = people.items.some(
    (item) => isMap(item) && same(String(item.get("email")), person.email),
  );
  if (listed) {
    throw new CommandError("conflict", `access.yaml already lists ${person.email}.`);
  }
  const node = doc.createNode({
    email: person.email,
    role: person.role,
    id: newSubjectId(),
    ...(person.admin === true ? { admin: true } : {}),
    ...(person.groups === undefined || person.groups.length === 0
      ? {}
      : { groups: [...person.groups] }),
    ...(person.scopes === undefined || person.scopes.length === 0
      ? {}
      : { scopes: [...person.scopes] }),
  });
  node.flow = true;
  for (const item of node.items) {
    if (isSeq(item.value)) {
      item.value.flow = true;
    }
  }
  people.add(node);
  return printed(doc);
}

/** What a routine the workspace owns may see and do, as access.yaml lists it. */
export interface RoutineEntry {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  readonly groups: readonly string[];
  readonly scopes: readonly string[];
}

/** The text with the routine listed so, in place of the entry it had. */
export function setRoutine(text: string, { groups, scopes, ...entry }: RoutineEntry): string {
  const doc = documentOf(text);
  const node = doc.createNode({
    ...entry,
    ...(groups.length === 0 ? {} : { groups: [...groups] }),
    ...(scopes.length === 0 ? {} : { scopes: [...scopes] }),
  });
  const list = routineList(doc);
  const at = list.items.findIndex((item) => isMap(item) && item.get("id") === entry.id);
  if (at < 0) {
    list.add(node);
  } else {
    list.items[at] = node;
  }
  return printed(doc);
}

/** The text without the routine, and without the list once it is empty. */
export function removeRoutineEntry(text: string, id: string): string {
  const doc = documentOf(text);
  const list = routineList(doc);
  list.items = list.items.filter((item) => !(isMap(item) && item.get("id") === id));
  if (list.items.length === 0) {
    mapOf(doc).delete("routines");
  }
  return printed(doc);
}

function routineList(doc: Document): YAMLSeq {
  const root = mapOf(doc);
  const list = root.get("routines", true);
  if (isSeq(list)) {
    return list;
  }
  const made = doc.createNode([]);
  root.set("routines", made);
  return made;
}

/** The text with the person's role or admin flag changed. An admin flag taken away is left out. */
export function changePerson(text: string, email: string, change: PersonChange): string {
  const doc = documentOf(text);
  const entry = entryOf(doc, email);
  if (change.role !== undefined) {
    entry.set("role", change.role);
  }
  if (change.admin === true) {
    entry.set("admin", true);
  } else if (change.admin === false) {
    entry.delete("admin");
  }
  return printed(doc);
}

/** The text without the person, and the comment above them. */
export function removePerson(text: string, email: string): string {
  const doc = documentOf(text);
  const people = peopleOf(doc);
  const entry = entryOf(doc, email);
  people.items = people.items.filter((item) => item !== entry);
  return printed(doc);
}
