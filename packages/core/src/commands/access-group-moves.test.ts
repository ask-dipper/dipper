// access.group.rename and access.group.remove change every file that names the group in one
// commit as the person, and refuse a removal that would leave a cube, an event, or a skill with no
// group.
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runAccess } from "../test/access-op.ts";
import { testContext } from "../test/context.ts";
import { failed, fixtureRepo, logOf } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

const git = async (repoDir: string, args: readonly string[]) =>
  promisify(execFile)("git", ["-C", repoDir, ...args]);

/** Acme's repo, committed once, so each change is its own commit. */
async function acme(): Promise<string> {
  const repoDir = await fixtureRepo();
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Start"]);
  return repoDir;
}

const textOf = async (repoDir: string, file: string) => readFile(join(repoDir, file), "utf8");

async function run(repoDir: string, email: string, command: string, input: unknown) {
  const access = await textOf(repoDir, "access.yaml");
  const context = testContext({ person: findPerson(access, email), cube: fake.cube, repoDir });
  return runAccess(command, input, context);
}

describe("group.rename", () => {
  it("renames the group in access.yaml, apps, events, and the Cube model, in one commit", async () => {
    const repoDir = await acme();
    const before = await Promise.all(
      ["access.yaml", "apps/margins/app.yaml", "events.yaml", "model/cubes/margins.yml"].map(
        async (file) => textOf(repoDir, file),
      ),
    );
    const answer = await run(repoDir, "dev@acme.com", "group.rename", {
      group: "finance",
      to: "money",
    });
    expect(answer).toEqual({
      ok: true,
      result: {
        group: "money",
        files: ["access.yaml", "apps/margins/app.yaml", "events.yaml", "model/cubes/margins.yml"],
      },
    });
    expect(await logOf(repoDir)).toEqual([
      "dev@acme.com: Rename group finance to money",
      "setup@acme.com: Start",
    ]);
    const [access, app, events, cube] = before;
    // Only the names change: a comment that says "finance" stays as it was.
    expect(await textOf(repoDir, "access.yaml")).toBe(
      access
        ?.replaceAll("[finance", "[money")
        .replace("  finance: Margins and COGS", "  money: Margins and COGS"),
    );
    expect(await textOf(repoDir, "apps/margins/app.yaml")).toBe(
      app?.replace("groups: [finance]", "groups: [money]"),
    );
    expect(await textOf(repoDir, "events.yaml")).toBe(
      events?.replace("groups: [finance]", "groups: [money]"),
    );
    expect(await textOf(repoDir, "model/cubes/margins.yml")).toBe(
      cube?.replace("- group: finance", "- group: money"),
    );
  });

  it("renames it in a skill's front matter", async () => {
    const repoDir = await acme();
    const before = await textOf(repoDir, "skills/promotion-recap/SKILL.md");
    const answer = await run(repoDir, "maya@acme.com", "group.rename", {
      group: "marketing",
      to: "growth",
    });
    expect(answer).toMatchObject({ ok: true });
    expect(await textOf(repoDir, "skills/promotion-recap/SKILL.md")).toBe(
      before.replace("groups: [marketing]", "groups: [growth]"),
    );
  });

  it("refuses a built-in group, a name taken, and a viewer", async () => {
    const repoDir = await acme();
    await expect(
      run(repoDir, "dev@acme.com", "group.rename", { group: "pii", to: "personal" }),
    ).resolves.toEqual(
      failed("invalid_input", "pii is a built-in group. It can't be renamed or removed."),
    );
    await expect(
      run(repoDir, "dev@acme.com", "group.rename", { group: "finance", to: "marketing" }),
    ).resolves.toEqual(failed("conflict", "access.yaml already has the group marketing."));
    await expect(
      run(repoDir, "sam@acme.com", "group.rename", { group: "finance", to: "money" }),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await logOf(repoDir)).toEqual(["setup@acme.com: Start"]);
  });

  it("refuses a name a scope has, since Cube reads groups and scopes as one list", async () => {
    const repoDir = await acme();
    await run(repoDir, "maya@acme.com", "scope.create", {
      scope: "profitability",
      description: "COGS and margin",
    });
    await expect(
      run(repoDir, "dev@acme.com", "group.rename", {
        group: "finance",
        to: "profitability",
      }),
    ).resolves.toEqual(failed("conflict", "access.yaml already has the scope profitability."));
    await expect(
      run(repoDir, "dev@acme.com", "group.rename", { group: "finance", to: "dipper" }),
    ).resolves.toEqual(failed("invalid_input", "dipper is a built-in name. Pick another."));
  });
});

describe("group.remove", () => {
  it("takes the group out of people, apps, and cube policies, in one commit", async () => {
    const repoDir = await acme();
    // Brand also sees the margins app and cube, beside finance.
    await run(repoDir, "maya@acme.com", "group.create", {
      group: "brand",
      description: "Brand team",
      people: ["sam@acme.com"],
    });
    const app = await textOf(repoDir, "apps/margins/app.yaml");
    await writeFile(
      join(repoDir, "apps/margins/app.yaml"),
      app.replace("groups: [finance]", "groups: [finance, brand]"),
    );
    const cube = await textOf(repoDir, "model/cubes/margins.yml");
    await writeFile(
      join(repoDir, "model/cubes/margins.yml"),
      cube.replace(
        '      - group: finance\n        member_level: { includes: "*" }\n',
        '      - group: finance\n        member_level: { includes: "*" }\n      - group: brand\n        member_level: { includes: "*" }\n',
      ),
    );
    await git(repoDir, ["add", "."]);
    await git(repoDir, [
      "-c",
      "user.name=S",
      "-c",
      "user.email=s@acme.com",
      "commit",
      "-qm",
      "Brand",
    ]);

    const answer = await run(repoDir, "dev@acme.com", "group.remove", { group: "brand" });
    expect(answer).toEqual({
      ok: true,
      result: {
        group: "brand",
        files: ["access.yaml", "apps/margins/app.yaml", "model/cubes/margins.yml"],
      },
    });
    expect((await logOf(repoDir))[0]).toBe("dev@acme.com: Remove group brand");
    expect(await textOf(repoDir, "apps/margins/app.yaml")).toBe(app);
    expect(await textOf(repoDir, "model/cubes/margins.yml")).toBe(cube);
    const access = await textOf(repoDir, "access.yaml");
    expect(access).not.toContain("brand");
    expect(findPerson(access, "sam@acme.com").groups).toEqual(["everyone", "marketing"]);
  });

  it("refuses when an event would be left with no group, and changes nothing", async () => {
    const repoDir = await acme();
    await expect(
      run(repoDir, "dev@acme.com", "group.remove", { group: "finance" }),
    ).resolves.toEqual(
      failed(
        "conflict",
        "An event in events.yaml is only for finance. Give it another group or remove it first.",
      ),
    );
    expect(await logOf(repoDir)).toEqual(["setup@acme.com: Start"]);
  });

  it("refuses when a skill would be left with no group", async () => {
    const repoDir = await acme();
    await expect(
      run(repoDir, "dev@acme.com", "group.remove", { group: "marketing" }),
    ).resolves.toEqual(
      failed(
        "conflict",
        "The skill in skills/promotion-recap/SKILL.md is only for marketing. Give it another group or remove it first.",
      ),
    );
  });

  it("refuses a group access.yaml lacks", async () => {
    const repoDir = await acme();
    await expect(run(repoDir, "dev@acme.com", "group.remove", { group: "brand" })).resolves.toEqual(
      failed("not_found", "access.yaml has no group brand."),
    );
  });
});
