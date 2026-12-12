// access.list and the group commands: admins and developers read and change groups in
// access.yaml, each change commits as them, and the next request sees it.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runAccess } from "../test/access-op.ts";
import { clientRepo, contextIn, failed, logOf, supportContext } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

async function run(email: string, command: string, input: unknown, repoDir?: string) {
  const dir = repoDir ?? (await clientRepo(true));
  return { dir, answer: await runAccess(command, input, contextIn(dir, email, fake.cube)) };
}

const accessIn = async (repoDir: string) => readFile(join(repoDir, "access.yaml"), "utf8");

describe("access.list", () => {
  it("gives a developer every person and every group but everyone, with who is in each", async () => {
    const { answer } = await run("omar@acme.com", "access.list", {});
    expect(answer).toMatchObject({
      ok: true,
      result: {
        people: [
          {
            email: "maya@acme.com",
            role: "editor",
            admin: true,
            support: false,
            groups: ["finance"],
          },
          {
            email: "li@acme.com",
            role: "editor",
            admin: false,
            support: false,
            groups: ["finance"],
          },
          {
            email: "omar@acme.com",
            role: "developer",
            admin: false,
            support: false,
            groups: ["finance", "marketing"],
          },
          {
            email: "sam@acme.com",
            role: "viewer",
            admin: false,
            support: false,
            groups: ["finance"],
          },
          { email: "nia@acme.com", role: "viewer", admin: true, support: false, groups: [] },
          {
            email: "ana@acme.com",
            role: "editor",
            admin: false,
            support: false,
            groups: ["marketing"],
          },
        ],
        groups: [
          {
            name: "finance",
            description: "Margins",
            builtIn: false,
            people: ["maya@acme.com", "li@acme.com", "omar@acme.com", "sam@acme.com"],
          },
          {
            name: "marketing",
            description: "Ads",
            builtIn: false,
            people: ["omar@acme.com", "ana@acme.com"],
          },
        ],
        scopes: [
          {
            name: "pii",
            description: "Customer names and emails",
            builtIn: true,
            people: [],
            groups: [],
          },
          {
            name: "lake",
            description: "Raw, staging, and mart tables in the sandbox",
            builtIn: true,
            people: [],
            groups: [],
          },
        ],
      },
    });
  });

  it("answers an admin whatever their role", async () => {
    const { answer } = await run("nia@acme.com", "access.list", {});
    expect(answer.ok).toBe(true);
  });

  it("refuses an editor who isn't an admin", async () => {
    const { answer } = await run("li@acme.com", "access.list", {});
    expect(answer).toEqual(
      failed("forbidden", "access.list needs the developer role or higher, an admin."),
    );
  });
});

describe("group.create", () => {
  it("adds the group with its people, commits as the person, and the next request sees it", async () => {
    const input = {
      group: "brand",
      description: "Campaigns",
      people: ["SAM@acme.com", "ana@acme.com"],
    };
    const { dir, answer } = await run("omar@acme.com", "group.create", input);
    expect(answer).toEqual({
      ok: true,
      result: {
        name: "brand",
        description: "Campaigns",
        builtIn: false,
        people: ["sam@acme.com", "ana@acme.com"],
        scopes: [],
      },
    });
    expect(await logOf(dir)).toEqual([
      "omar@acme.com: Add group brand, with sam@acme.com and ana@acme.com",
      "setup@acme.com: Start",
    ]);
    expect(findPerson(await accessIn(dir), "sam@acme.com").groups).toEqual([
      "everyone",
      "finance",
      "brand",
    ]);
  });

  it.each(["pii", "everyone", "dipper"])("refuses the built-in name %s", async (group) => {
    const { answer } = await run("maya@acme.com", "group.create", {
      group,
      description: "x",
    });
    expect(answer).toEqual(failed("invalid_input", `${group} is a built-in name. Pick another.`));
  });

  it("refuses a group the file has, and changes nothing", async () => {
    const { dir, answer } = await run("maya@acme.com", "group.create", {
      group: "finance",
      description: "Money",
    });
    expect(answer).toEqual(failed("conflict", "access.yaml already has the group finance."));
    expect(await logOf(dir)).toEqual(["setup@acme.com: Start"]);
  });

  it("refuses someone access.yaml doesn't list", async () => {
    const { answer } = await run("maya@acme.com", "group.create", {
      group: "brand",
      description: "Campaigns",
      people: ["zoe@acme.com"],
    });
    expect(answer).toEqual(
      failed(
        "not_found",
        "zoe@acme.com isn't listed in access.yaml. access.edit's person.add lists them first.",
      ),
    );
  });

  it("refuses a name that isn't lowercase", async () => {
    const { answer } = await run("maya@acme.com", "group.create", {
      group: "Brand",
      description: "Campaigns",
    });
    expect(answer).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("access.group.add_people and remove_people", () => {
  it("refuses a scope, which is given, not joined", async () => {
    const { answer } = await run("maya@acme.com", "group.add_people", {
      group: "pii",
      people: ["li@acme.com"],
    });
    expect(answer).toEqual(
      failed(
        "invalid_input",
        "pii is a scope, not a group. access.edit's scope.give and scope.take change who holds it.",
      ),
    );
  });

  it("takes people out, and commits as the person", async () => {
    const { dir, answer } = await run("omar@acme.com", "group.remove_people", {
      group: "finance",
      people: ["sam@acme.com", "li@acme.com"],
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { people: ["maya@acme.com", "omar@acme.com"] },
    });
    expect((await logOf(dir))[0]).toBe(
      "omar@acme.com: Remove sam@acme.com and li@acme.com from finance",
    );
  });

  it("refuses everyone, which holds every person", async () => {
    const { answer } = await run("maya@acme.com", "group.add_people", {
      group: "everyone",
      people: ["li@acme.com"],
    });
    expect(answer).toEqual(
      failed("invalid_input", "Everyone is in the everyone group. It can't change."),
    );
  });

  it("refuses a group the file lacks", async () => {
    const { answer } = await run("maya@acme.com", "group.add_people", {
      group: "brand",
      people: ["li@acme.com"],
    });
    expect(answer).toEqual(failed("not_found", "access.yaml has no group brand."));
  });

  it("refuses to change a support account's groups", async () => {
    const dir = await clientRepo(false);
    const access = await accessIn(dir);
    const withSupport = access.replace(
      "\ngroups:",
      "\n  - { email: support@dipper.dev, role: developer, support: true }\ngroups:",
    );
    await writeFile(join(dir, "access.yaml"), withSupport);
    const answer = await runAccess(
      "group.add_people",
      { group: "finance", people: ["support@dipper.dev"] },
      supportContext(dir, fake.cube),
    );
    expect(answer).toEqual(
      failed(
        "forbidden",
        "support@dipper.dev is Dipper's support account. Dipper's host changes it in the client repo.",
      ),
    );
  });
});

describe("group.describe", () => {
  it("changes what the group is for", async () => {
    const { dir, answer } = await run("omar@acme.com", "group.describe", {
      group: "marketing",
      description: "Ad spend",
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { name: "marketing", description: "Ad spend" },
    });
    expect(await accessIn(dir)).toContain("marketing: Ad spend }");
  });
});
