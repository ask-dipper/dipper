// access.scope.rename and access.scope.remove change every file that names the scope in one commit
// as the person, and refuse a removal while a cube's access policy names the scope.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runAccess } from "../test/access-op.ts";
import { git } from "../repo/git.ts";
import { testContext } from "../test/context.ts";
import { failed, fixtureRepo, logOf } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

const read = async (repoDir: string, file: string) => readFile(join(repoDir, file), "utf8");

/** Runs the command as Maya, Acme's admin, in the repo as it is now. */
async function asMaya(repoDir: string, command: string, input: unknown) {
  const person = findPerson(await read(repoDir, "access.yaml"), "maya@acme.com");
  return runAccess(command, input, testContext({ person, cube: fake.cube, repoDir }));
}

/** Acme with a profitability scope that Priya holds and the finance group carries, committed. */
async function withProfitability(): Promise<string> {
  const repoDir = await fixtureRepo();
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["add", "."]);
  await git(repoDir, [...who, "commit", "--quiet", "--message=Start"]);
  await asMaya(repoDir, "scope.create", {
    scope: "profitability",
    description: "COGS and margin",
    people: ["priya@acme.com"],
    groups: ["finance"],
  });
  return repoDir;
}

describe("scope.rename", () => {
  it("renames the scope where people and groups hold it, in one commit", async () => {
    const repoDir = await withProfitability();
    await expect(
      asMaya(repoDir, "scope.rename", { scope: "profitability", to: "margin_view" }),
    ).resolves.toEqual({ ok: true, result: { scope: "margin_view", files: ["access.yaml"] } });
    expect((await logOf(repoDir))[0]).toBe(
      "maya@acme.com: Rename scope profitability to margin_view",
    );
    const access = await read(repoDir, "access.yaml");
    expect(access).not.toContain("profitability");
    expect(findPerson(access, "priya@acme.com").scopes).toContain("margin_view");
    // dev@acme.com, in finance, holds it through the group.
    expect(findPerson(access, "dev@acme.com").scopes).toContain("margin_view");
  });

  it("renames it in a cube's access policy too", async () => {
    const repoDir = await withProfitability();
    const cube = await read(repoDir, "model/cubes/margins.yml");
    const named = cube.replace("- group: finance", "- group: profitability");
    await writeFile(join(repoDir, "model/cubes/margins.yml"), named);
    const answer = await asMaya(repoDir, "scope.rename", {
      scope: "profitability",
      to: "margin_view",
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { files: ["access.yaml", "model/cubes/margins.yml"] },
    });
    expect(await read(repoDir, "model/cubes/margins.yml")).toBe(
      named.replace("- group: profitability", "- group: margin_view"),
    );
  });

  it("refuses a built-in scope, and a name a group or a scope has", async () => {
    const repoDir = await withProfitability();
    await expect(
      asMaya(repoDir, "scope.rename", { scope: "pii", to: "personal" }),
    ).resolves.toEqual(
      failed("invalid_input", "pii is a built-in scope. It can't be renamed or removed."),
    );
    await expect(
      asMaya(repoDir, "scope.rename", { scope: "profitability", to: "finance" }),
    ).resolves.toEqual(failed("conflict", "access.yaml already has the group finance."));
    await expect(
      asMaya(repoDir, "scope.rename", { scope: "profitability", to: "lake" }),
    ).resolves.toEqual(failed("invalid_input", "lake is a built-in name. Pick another."));
  });
});

describe("scope.remove", () => {
  it("takes the scope from everyone who holds it and from access.yaml, in one commit", async () => {
    const repoDir = await withProfitability();
    await expect(asMaya(repoDir, "scope.remove", { scope: "profitability" })).resolves.toEqual({
      ok: true,
      result: { scope: "profitability", files: ["access.yaml"] },
    });
    expect((await logOf(repoDir))[0]).toBe("maya@acme.com: Remove scope profitability");
    const access = await read(repoDir, "access.yaml");
    expect(access).not.toContain("profitability");
    expect(findPerson(access, "priya@acme.com").scopes).toEqual([]);
  });

  it("refuses while a cube's access policy names it, with the file, and changes nothing", async () => {
    const repoDir = await withProfitability();
    const cube = await read(repoDir, "model/cubes/margins.yml");
    await writeFile(
      join(repoDir, "model/cubes/margins.yml"),
      cube.replace(
        '      - group: finance\n        member_level: { includes: "*" }\n',
        '      - group: finance\n        member_level: { includes: "*" }\n      - group: profitability\n        member_level: { includes: "*" }\n',
      ),
    );
    const log = await logOf(repoDir);
    await expect(asMaya(repoDir, "scope.remove", { scope: "profitability" })).resolves.toEqual(
      failed(
        "conflict",
        "An access policy in model/cubes/margins.yml names profitability. Take profitability out of it first, so no values show or hide by accident.",
      ),
    );
    expect(await logOf(repoDir)).toEqual(log);
    expect(await read(repoDir, "access.yaml")).toContain("profitability");
  });

  it("refuses a built-in scope and one access.yaml lacks", async () => {
    const repoDir = await withProfitability();
    await expect(asMaya(repoDir, "scope.remove", { scope: "lake" })).resolves.toEqual(
      failed("invalid_input", "lake is a built-in scope. It can't be renamed or removed."),
    );
    await expect(asMaya(repoDir, "scope.remove", { scope: "wholesale" })).resolves.toEqual(
      failed("not_found", "access.yaml has no scope wholesale."),
    );
  });
});
