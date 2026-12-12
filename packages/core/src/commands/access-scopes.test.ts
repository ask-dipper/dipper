// The scope commands: admins and developers give and take scopes in access.yaml, for people and
// for groups, each change commits as them, and a scope never opens an app.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runAccess } from "../test/access-op.ts";
import { clientRepo, contextIn, failed, logOf } from "./client-repo.ts";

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

describe("scope.create", () => {
  it("adds the scope for people and groups, commits as the person, and the next request sees it", async () => {
    const { dir, answer } = await run("omar@acme.com", "scope.create", {
      scope: "profitability",
      description: "COGS and margin",
      people: ["ANA@acme.com"],
      groups: ["finance"],
    });
    expect(answer).toEqual({
      ok: true,
      result: {
        name: "profitability",
        description: "COGS and margin",
        builtIn: false,
        people: ["ana@acme.com"],
        groups: ["finance"],
      },
    });
    expect(await logOf(dir)).toEqual([
      "omar@acme.com: Add scope profitability, for ana@acme.com and the group finance",
      "setup@acme.com: Start",
    ]);
    const access = await accessIn(dir);
    expect(access).toContain("finance: { about: Margins, scopes: [profitability] }");
    // Ana holds it directly, and Sam through finance. Neither joined a group.
    expect(findPerson(access, "ana@acme.com")).toMatchObject({
      groups: ["everyone", "marketing", "profitability"],
      ownScopes: ["profitability"],
    });
    expect(findPerson(access, "sam@acme.com")).toMatchObject({
      groups: ["everyone", "finance", "profitability"],
      scopes: ["profitability"],
      ownScopes: [],
    });
  });

  it.each(["pii", "everyone", "dipper"])("refuses the built-in name %s", async (scope) => {
    const { answer } = await run("maya@acme.com", "scope.create", {
      scope,
      description: "x",
    });
    expect(answer).toEqual(failed("invalid_input", `${scope} is a built-in name. Pick another.`));
  });

  it("refuses a name a group has, and an editor who isn't an admin", async () => {
    const taken = await run("maya@acme.com", "scope.create", {
      scope: "finance",
      description: "x",
    });
    expect(taken.answer).toEqual(failed("conflict", "access.yaml already has the group finance."));
    const editor = await run("li@acme.com", "scope.create", {
      scope: "wholesale",
      description: "x",
    });
    expect(editor.answer).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("access.scope.give and take", () => {
  it("gives a built-in scope to a person, then takes it away", async () => {
    const { dir, answer } = await run("maya@acme.com", "scope.give", {
      scope: "pii",
      people: ["li@acme.com"],
    });
    expect(answer).toMatchObject({ ok: true, result: { name: "pii", people: ["li@acme.com"] } });
    expect(await accessIn(dir)).toContain(
      "{ email: li@acme.com, role: editor, groups: [finance], scopes: [pii] }",
    );
    expect((await logOf(dir))[0]).toBe("maya@acme.com: Give pii to li@acme.com");
    const taken = await run(
      "maya@acme.com",
      "scope.take",
      {
        scope: "pii",
        people: ["li@acme.com"],
      },
      dir,
    );
    expect(taken.answer).toMatchObject({ ok: true, result: { people: [] } });
    expect(await accessIn(dir)).toContain(
      "{ email: li@acme.com, role: editor, groups: [finance] }",
    );
  });

  it("lets a group carry a scope, and stop carrying it", async () => {
    const { dir } = await run("maya@acme.com", "scope.give", {
      scope: "pii",
      groups: ["marketing"],
    });
    expect(findPerson(await accessIn(dir), "ana@acme.com").scopes).toEqual(["pii"]);
    const taken = await run(
      "maya@acme.com",
      "scope.take",
      {
        scope: "pii",
        groups: ["marketing"],
      },
      dir,
    );
    expect(taken.answer).toMatchObject({ ok: true, result: { groups: [] } });
    expect(findPerson(await accessIn(dir), "ana@acme.com").scopes).toEqual([]);
  });

  it("refuses a scope the file lacks, a call with nobody, and a group that is a scope", async () => {
    const missing = await run("maya@acme.com", "scope.give", {
      scope: "wholesale",
      people: ["li@acme.com"],
    });
    expect(missing.answer).toEqual(
      failed(
        "not_found",
        "access.yaml has no scope wholesale. access.edit's scope.create adds one.",
      ),
    );
    const nobody = await run("maya@acme.com", "scope.give", { scope: "pii" });
    expect(nobody.answer).toEqual(
      failed("invalid_input", "scope.give needs people, groups, or both."),
    );
    const scope = await run("maya@acme.com", "scope.give", {
      scope: "pii",
      groups: ["lake"],
    });
    expect(scope.answer).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("scope.describe", () => {
  it("changes what a built-in scope is for", async () => {
    const { dir, answer } = await run("maya@acme.com", "scope.describe", {
      scope: "pii",
      description: "Customer names, emails, and postal codes",
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { name: "pii", description: "Customer names, emails, and postal codes" },
    });
    expect((await logOf(dir))[0]).toBe("maya@acme.com: Describe scope pii");
  });
});

describe("a scope and an app", () => {
  it("can't be shared with: a scope never opens an app", async () => {
    const { answer } = await run("li@acme.com", "app.set", {
      app: "sales",
      visibility: "restricted",
      groups: ["finance", "pii"],
    });
    expect(answer).toEqual(
      failed(
        "invalid_input",
        "pii is a scope, not a group. A scope decides what people see inside the app, and never opens it: share the app with a group.",
      ),
    );
  });
});
