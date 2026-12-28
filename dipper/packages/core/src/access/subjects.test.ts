import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson, identityIn, parseAccess } from "./access.ts";
import {
  addGroup,
  addPerson,
  changePerson,
  describeGroup,
  removePeople,
  removePerson,
} from "./edit.ts";
import { readAccessFile } from "./file.ts";
import { removeGroupIn, renameGroupIn } from "./group-names.ts";
import { prepareAccessSubjects } from "./subjects.ts";
import { subjectIdOf, type SubjectEntry } from "../repo/subject.ts";
import { clientRepoWith } from "../test/client-repo.ts";

const legacy = `# Our workspace
people:
  - { email: admin@example.com, role: viewer, admin: true }
  - { email: Dev@example.com, role: developer, groups: [sales] }
  - { email: support@example.com, role: viewer, support: true }
groups:
  sales: Sales team
  finance: { about: Finance, scopes: [pii] }
`;

function id(entries: SubjectEntry[], name: string) {
  const value = entries.find((entry) => entry.name === name)?.id;
  expect(subjectIdOf(value)).toBeDefined();
  return value;
}

it("prepares legacy identities without writing, exposing IDs through access, or changing permissions", async () => {
  const repoDir = await clientRepoWith("access.yaml", legacy, false);
  const context = { repoDir, person: findPerson(legacy, "admin@example.com") };
  expect(
    identityIn(legacy, context.person.email)
      .subjects()
      .every((entry) => entry.id === undefined),
  ).toBe(true);
  const changes = await prepareAccessSubjects(context);
  expect(changes.map(({ file }) => file)).toEqual(["access.yaml"]);
  expect(await readAccessFile(repoDir)).toBe(legacy);
  const text = changes[0]?.text ?? "";
  expect(text).toContain("# Our workspace");
  expect(parseAccess(text)).toEqual(parseAccess(legacy));
  await writeFile(join(repoDir, "access.yaml"), text);
  expect(await prepareAccessSubjects(context)).toEqual([]);
  const entries = identityIn(text, context.person.email).subjects();
  expect(entries).toHaveLength(7);
  expect(new Set(entries.map(({ name }) => id(entries, name))).size).toBe(6);
  expect(id(entries, "workspace")).toBe(id(entries, "everyone"));
  expect(entries.filter(({ visible }) => !visible).map(({ name }) => name)).toEqual([
    "support@example.com",
  ]);
});

it("keeps hidden entries for ambiguity checks but revokes group visibility on removal, even for developers", async () => {
  const repoDir = await clientRepoWith("access.yaml", legacy, false);
  const [change] = await prepareAccessSubjects({
    repoDir,
    person: findPerson(legacy, "admin@example.com"),
  });
  const prepared = change?.text ?? "";
  function visible(text: string) {
    const entries = identityIn(text, "dev@example.com").subjects();
    expect(entries).toHaveLength(7);
    expect(entries.every((entry) => entry.id !== undefined)).toBe(true);
    return entries
      .filter((entry) => entry.visible)
      .map(({ name }) => name)
      .sort();
  }
  expect(visible(prepared)).toEqual(["Dev@example.com", "everyone", "sales", "workspace"]);
  expect(visible(removePeople(prepared, "sales", ["dev@example.com"]))).toEqual([
    "Dev@example.com",
    "everyone",
    "workspace",
  ]);
});

it("keeps IDs across updates, rename and backfill but not recreation", async () => {
  const repoDir = await clientRepoWith("access.yaml", legacy, false);
  const context = { repoDir, person: findPerson(legacy, "admin@example.com") };
  const entries = (text: string) => identityIn(text, context.person.email).subjects();
  const person = "new@example.com";
  const create = (text: string) =>
    addGroup(addPerson(text, { email: person, role: "viewer" }), "brand", "Brand");
  const created = create(legacy);
  await writeFile(join(repoDir, "access.yaml"), created);
  const first = entries(created);
  expect(first.filter((entry) => entry.id !== undefined)).toHaveLength(2);
  const filled = (await prepareAccessSubjects(context))[0]?.text ?? "";
  const renamed = renameGroupIn(
    "access",
    describeGroup(changePerson(filled, person, { role: "editor" }), "brand", "New"),
    "brand",
    "ads",
  );
  const second = entries(renamed);
  expect(id(second, "ads")).toBe(id(first, "brand"));
  expect(id(second, person)).toBe(id(first, person));
  const removed = removeGroupIn("access", removePerson(renamed, person), "ads", "access.yaml");
  if ("refused" in removed) {
    throw new Error(removed.refused);
  }
  const recreated = entries(create(removed.text));
  expect(id(recreated, "brand")).not.toBe(id(first, "brand"));
  expect(id(recreated, person)).not.toBe(id(first, person));
});
