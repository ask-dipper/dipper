// A personal skill shared with a group follows the group's rename and removal.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { resultOf } from "../command.ts";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";

const Made = Type.Object({ id: Type.String() });

/** Li's skill, shared with marketing, which ana is in and sam isn't. */
async function shared() {
  const repoDir = await clientRepo(true);
  const libraryDir = await tempFolder();
  // Each person as access.yaml has them now, since these tests change their groups.
  const run = async (email: string, command: string, input: object) =>
    runCommand(command, input, {
      ...contextIn(repoDir, email, { apiUrl: "http://127.0.0.1", secret: "test" }),
      person: findPerson(await readAccessFile(repoDir), email),
      libraryDir,
    });
  const made = await run("li@acme.com", "skill.create", {
    title: "Price a quote",
    description: "Price a quote.",
    instructions: "1. Read the list.",
    intendedAudience: "Marketing",
  });
  const { id } = Value.Parse(Made, resultOf(made));
  const audience = { people: [], groups: ["marketing"], workspace: false };
  resultOf(await run("li@acme.com", "skill.share", { id, version: 1, audience }));
  const edit = async (op: object) =>
    resultOf(await run("maya@acme.com", "access.edit", { ops: [op] }));
  const read = async (email: string) => run(email, "skill.inspect", { id });
  return { edit, read, libraryDir, run };
}

const NOT_FOUND = { ok: false, error: { code: "not_found" } };

it("keeps a skill shared with a group once the group is renamed", async () => {
  const { edit, read } = await shared();
  await edit({ op: "group.rename", group: "marketing", to: "growth" });
  expect(await read("ana@acme.com")).toMatchObject({ ok: true });
  expect(await read("li@acme.com")).toMatchObject({
    result: { audience: "Group · growth", version: 3 },
  });
  // The old name is another team's now.
  await edit({
    op: "group.create",
    group: "marketing",
    description: "Ads",
    people: ["sam@acme.com"],
  });
  expect(await read("sam@acme.com")).toMatchObject(NOT_FOUND);
});

it("doesn't show a skill to a new group under a removed group's name", async () => {
  const { edit, read } = await shared();
  await edit({ op: "group.remove", group: "marketing" });
  expect(await read("li@acme.com")).toMatchObject({ result: { audience: "Only you" } });
  await edit({
    op: "group.create",
    group: "marketing",
    description: "Ads",
    people: ["sam@acme.com"],
  });
  expect(await read("sam@acme.com")).toMatchObject(NOT_FOUND);
});

it("says so when the group is renamed but its shares couldn't follow", async () => {
  const { run, libraryDir } = await shared();
  await writeFile(join(libraryDir, "library.sqlite"), "not a database");
  const op = { op: "group.rename", group: "marketing", to: "growth" };
  const renamed = await run("maya@acme.com", "access.edit", { ops: [op] });
  expect(JSON.stringify(renamed)).toContain("access.yaml is changed, but");
  const people = JSON.stringify(await run("maya@acme.com", "access.list", {}));
  expect(people).toContain("growth");
});
