// Dipper won't change an access.yaml whose entries share values with YAML anchors, aliases or merge
// keys, since a change to one person could reach another (concept/access.md#changing-people-and-groups).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { parseAccess } from "../access/access.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, failed, logOf } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";

const file = (maya: string, li: string, start = "") => `${start}people:
  - { email: ${MAYA}, role: developer, admin: true, ${maya} }
  - { email: ${LI}, ${li} }
groups: { finance: Money., marketing: Ads. }
`;
const LISTS = file("groups: &team [finance]", "role: viewer, groups: *team");
const PLAIN = file("groups: [finance]", "role: viewer, groups: [finance]");

async function repoWith(access: string) {
  const dir = await clientRepo(true);
  await writeFile(join(dir, "access.yaml"), access);
  await commitAll(dir, "Set access");
  const edit = async (...ops: object[]) => runCommand("access.edit", { ops }, fake.as(MAYA, dir));
  return { dir, edit, text: async () => readFile(join(dir, "access.yaml"), "utf8") };
}

const REFUSED = failed(
  "invalid_file",
  "access.yaml uses YAML anchors or aliases (&, * or <<:), so Dipper can't change it safely. Nothing changed. Write each list out in full, then try again.",
);

describe("an access.yaml whose entries share values", () => {
  it.each([
    { op: "group.add_people", group: "marketing", people: [MAYA] },
    { op: "group.remove_people", group: "finance", people: [LI] },
    { op: "person.change", email: LI, role: "editor" },
    { op: "group.rename", group: "finance", to: "money" },
  ])("is refused and left as it was, for $op", async (op) => {
    const { dir, edit, text } = await repoWith(LISTS);
    const history = await logOf(dir);
    expect(await edit(op)).toEqual(REFUSED);
    expect(await text()).toBe(LISTS);
    expect(await logOf(dir)).toEqual(history);
    // Reading it still works.
    expect(parseAccess(LISTS).people[1]?.groups).toContain("finance");
  });

  it.each([
    ["an anchor nothing uses", file("groups: &team [finance]", "role: viewer")],
    [
      "a merge key",
      file("groups: [finance]", "<<: { role: viewer, groups: [finance] }", "%YAML 1.1\n---\n"),
    ],
  ])("is refused for %s", async (_name, access) => {
    const { edit, text } = await repoWith(access);
    expect(await edit({ op: "person.change", email: LI, role: "editor" })).toEqual(REFUSED);
    expect(await text()).toBe(access);
  });

  it("is refused for new permanent IDs", async () => {
    const { dir, text } = await repoWith(LISTS);
    expect(await runCommand("subject.initialize", {}, fake.as(MAYA, dir))).toEqual(REFUSED);
    expect(await text()).toBe(LISTS);
  });
});

it("changes a plain access.yaml as before", async () => {
  const { edit, text } = await repoWith(PLAIN);
  expect(
    await edit(
      { op: "group.add_people", group: "marketing", people: [MAYA] },
      { op: "group.remove_people", group: "finance", people: [LI] },
      { op: "person.change", email: LI, role: "editor" },
    ),
  ).toMatchObject({ ok: true });
  expect(await text()).toBe(file("groups: [finance, marketing]", "role: editor"));
});
