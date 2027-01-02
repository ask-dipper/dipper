// access.edit: several changes to people, groups, and scopes in one commit, all or none of them,
// and a rename or a removal on its own.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryStore } from "../test/tokens.ts";
import { clientRepo, failed, logOf } from "../test/client-repo.ts";

const fake = fakeCube();

const accessIn = async (repoDir: string) => readFile(join(repoDir, "access.yaml"), "utf8");

describe("access.edit", () => {
  it("makes its ops in order, in one commit, and returns each one as it is after them all", async () => {
    const dir = await clientRepo(true);
    const ops = [
      { op: "person.add", email: "zoe@acme.com", role: "viewer" },
      { op: "group.create", group: "brand", description: "Campaigns", people: ["zoe@acme.com"] },
      { op: "scope.give", scope: "pii", groups: ["brand"] },
      { op: "person.change", email: "sam@acme.com", role: "developer" },
    ];
    const answer = await runCommand("access.edit", { ops }, fake.as("maya@acme.com", dir));
    expect(answer).toMatchObject({
      ok: true,
      result: {
        results: [
          { email: "zoe@acme.com", role: "viewer", groups: ["brand"], groupScopes: ["pii"] },
          { name: "brand", people: ["zoe@acme.com"], scopes: ["pii"] },
          { name: "pii", groups: ["brand"] },
          { email: "sam@acme.com", role: "developer" },
        ],
      },
    });
    expect(await logOf(dir)).toEqual([
      "maya@acme.com: Add zoe@acme.com as a viewer; Add group brand, with zoe@acme.com; Give pii to the group brand; Make sam@acme.com a developer",
      "setup@acme.com: Start",
    ]);
    const saved = await accessIn(dir);
    expect(findPerson(saved, "zoe@acme.com").scopes).toContain("pii");
    expect(findPerson(saved, "sam@acme.com").role).toBe("developer");
  });

  it.each([
    { op: "group.add_people", group: "brand", people: ["nobody@acme.com"] },
    { op: "person.change", email: "nobody@acme.com", role: "editor" },
  ])("changes nothing when one op, $op, names someone unlisted", async (refused) => {
    const dir = await clientRepo(true);
    const before = await accessIn(dir);
    const ops = [{ op: "group.create", group: "brand", description: "Campaigns" }, refused];
    const answer = await runCommand("access.edit", { ops }, fake.as("maya@acme.com", dir));
    expect(answer).toEqual(
      failed(
        "not_found",
        "nobody@acme.com isn't listed in access.yaml. access.edit's person.add lists them first.",
      ),
    );
    expect(await accessIn(dir)).toBe(before);
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });

  it("ends the credentials of whoever it lists or takes off, or says it couldn't", async () => {
    const ops = [{ op: "person.remove", email: "sam@acme.com" }];
    const editIn = async (more: Partial<Context>) =>
      runCommand(
        "access.edit",
        { ops },
        { ...fake.as("maya@acme.com", await clientRepo(true)), ...more },
      );
    const tokens = memoryStore();
    await tokens.create("sam@acme.com", "Script", 7);
    expect(await editIn({ signsIn: true, tokens })).toMatchObject({
      ok: true,
      result: { signIns: { ended: true } },
    });
    expect(await tokens.list()).toEqual([]);

    const alone = await editIn({ signsIn: true });
    expect(alone).toMatchObject({ ok: true, result: { signIns: { ended: false } } });
    expect(JSON.stringify(alone)).toContain("couldn't end the old sign-ins");

    const nobodySignsIn = await editIn({});
    expect(nobodySignsIn.ok && nobodySignsIn.result).not.toHaveProperty("signIns");
  });

  it("goes by the caller's access when the change is made, not when they asked", async () => {
    const dir = await clientRepo(true);
    // Both are admins when they ask, and each asks to take the other off.
    const maya = fake.as("maya@acme.com", dir);
    const nia = fake.as("nia@acme.com", dir);
    const removes = (email: string) => ({ ops: [{ op: "person.remove", email }] });
    expect(await runCommand("access.edit", removes("nia@acme.com"), maya)).toMatchObject({
      ok: true,
    });
    expect(await runCommand("access.edit", removes("maya@acme.com"), nia)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(findPerson(await accessIn(dir), "maya@acme.com").admin).toBe(true);
  });

  it.each([
    { op: "group.create", group: "brand", description: "Campaigns" },
    { op: "group.rename", group: "finance", to: "money" },
  ])("refuses $op from someone who stopped managing people meanwhile", async (op) => {
    const dir = await clientRepo(true);
    const omar = fake.as("omar@acme.com", dir);
    const demote = { ops: [{ op: "person.change", email: "omar@acme.com", role: "viewer" }] };
    await runCommand("access.edit", demote, fake.as("maya@acme.com", dir));
    const before = await accessIn(dir);
    expect(await runCommand("access.edit", { ops: [op] }, omar)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await accessIn(dir)).toBe(before);
  });

  it("renames or removes a group or a scope only on its own", async () => {
    const dir = await clientRepo(true);
    const ops = [
      { op: "group.rename", group: "finance", to: "money" },
      { op: "person.remove", email: "sam@acme.com" },
    ];
    const answer = await runCommand("access.edit", { ops }, fake.as("maya@acme.com", dir));
    expect(answer).toEqual(
      failed(
        "invalid_input",
        "Rename or remove a group or a scope on its own, in an access.edit of its own.",
      ),
    );
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });
});
