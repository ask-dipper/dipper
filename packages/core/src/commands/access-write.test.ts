// access.edit: several changes to people, groups, and scopes in one commit, all or none of them,
// and a rename or a removal on its own.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStore } from "../test/tokens.ts";
import { clientRepo, contextIn, failed, logOf } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

const accessIn = async (repoDir: string) => readFile(join(repoDir, "access.yaml"), "utf8");

describe("access.edit", () => {
  it("makes its ops in order, in one commit, and returns each one as it is after them all", async () => {
    const dir = await clientRepo(true);
    const ops = [
      { op: "person.add", email: "zoe@acme.com", role: "viewer" },
      { op: "group.create", group: "brand", description: "Campaigns", people: ["zoe@acme.com"] },
      { op: "scope.give", scope: "pii", groups: ["brand"] },
    ];
    const answer = await runCommand(
      "access.edit",
      { ops },
      contextIn(dir, "maya@acme.com", fake.cube),
    );
    expect(answer).toMatchObject({
      ok: true,
      result: {
        results: [
          { email: "zoe@acme.com", role: "viewer", groups: ["brand"], groupScopes: ["pii"] },
          { name: "brand", people: ["zoe@acme.com"], scopes: ["pii"] },
          { name: "pii", groups: ["brand"] },
        ],
      },
    });
    expect(await logOf(dir)).toEqual([
      "maya@acme.com: Add zoe@acme.com as a viewer; Add group brand, with zoe@acme.com; Give pii to the group brand",
      "setup@acme.com: Start",
    ]);
    expect(findPerson(await accessIn(dir), "zoe@acme.com").scopes).toContain("pii");
  });

  it("changes nothing when one op is refused", async () => {
    const dir = await clientRepo(true);
    const before = await accessIn(dir);
    const ops = [
      { op: "group.create", group: "brand", description: "Campaigns" },
      { op: "group.add_people", group: "brand", people: ["nobody@acme.com"] },
    ];
    const answer = await runCommand(
      "access.edit",
      { ops },
      contextIn(dir, "maya@acme.com", fake.cube),
    );
    expect(answer).toEqual(
      failed(
        "not_found",
        "nobody@acme.com isn't listed in access.yaml. access.edit's person.add lists them first.",
      ),
    );
    expect(await accessIn(dir)).toBe(before);
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });

  it("sets five people's roles in a single commit", async () => {
    const dir = await clientRepo(true);
    const people = ["sam", "li", "omar", "ana", "nia"].map((name) => `${name}@acme.com`);
    const ops = people.map((email) => ({ op: "person.change", email, role: "developer" }));
    const answer = await runCommand(
      "access.edit",
      { ops },
      contextIn(dir, "maya@acme.com", fake.cube),
    );
    expect(answer).toMatchObject({ ok: true });
    expect(await logOf(dir)).toHaveLength(2);
    const updated = await accessIn(dir);
    expect(people.map((email) => findPerson(updated, email).role)).toEqual(
      Array.from({ length: 5 }, () => "developer"),
    );
  });

  it("keeps existing roles when one person in a bulk role change is missing", async () => {
    const dir = await clientRepo(true);
    const before = await accessIn(dir);
    const ops = ["sam@acme.com", "nobody@acme.com"].map((email) => ({
      op: "person.change",
      email,
      role: "editor",
    }));
    const answer = await runCommand(
      "access.edit",
      { ops },
      contextIn(dir, "maya@acme.com", fake.cube),
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await accessIn(dir)).toBe(before);
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });

  it("ends the credentials of whoever it lists or takes off, or says it couldn't", async () => {
    const ops = [{ op: "person.remove", email: "sam@acme.com" }];
    const editIn = async (more: Partial<Context>) =>
      runCommand(
        "access.edit",
        { ops },
        { ...contextIn(await clientRepo(true), "maya@acme.com", fake.cube), ...more },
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

  it("renames or removes a group or a scope only on its own", async () => {
    const dir = await clientRepo(true);
    const ops = [
      { op: "group.rename", group: "finance", to: "money" },
      { op: "person.remove", email: "sam@acme.com" },
    ];
    const answer = await runCommand(
      "access.edit",
      { ops },
      contextIn(dir, "maya@acme.com", fake.cube),
    );
    expect(answer).toEqual(
      failed(
        "invalid_input",
        "Rename or remove a group or a scope on its own, in an access.edit of its own.",
      ),
    );
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });
});
