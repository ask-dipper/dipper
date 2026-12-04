// access.person.add, change, and remove: admins and developers manage who can sign in, only an
// admin touches the admin flag or an admin, and nobody changes themselves.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runAccess } from "../test/access-op.ts";
import { memoryStore } from "../test/tokens.ts";
import { clientRepo, contextIn, failed, logOf } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

async function run(email: string, command: string, input: unknown) {
  const dir = await clientRepo(true);
  return { dir, answer: await runAccess(command, input, contextIn(dir, email, fake.cube)) };
}

const accessIn = async (repoDir: string) => readFile(join(repoDir, "access.yaml"), "utf8");

describe("person.add", () => {
  it("lists a new person with a role and groups, and commits as the person", async () => {
    const input = { email: "zoe@acme.com", role: "viewer", groups: ["marketing"] };
    const { dir, answer } = await run("omar@acme.com", "person.add", input);
    expect(answer).toEqual({
      ok: true,
      result: {
        email: "zoe@acme.com",
        role: "viewer",
        admin: false,
        support: false,
        groups: ["marketing"],
        scopes: [],
        groupScopes: [],
      },
    });
    expect((await logOf(dir))[0]).toBe("omar@acme.com: Add zoe@acme.com as a viewer");
    expect(findPerson(await accessIn(dir), "zoe@acme.com").role).toBe("viewer");
  });

  it("lets an admin add an admin", async () => {
    const input = { email: "zoe@acme.com", role: "editor", admin: true };
    const { dir, answer } = await run("maya@acme.com", "person.add", input);
    expect(answer).toMatchObject({ ok: true, result: { admin: true } });
    expect((await logOf(dir))[0]).toBe("maya@acme.com: Add zoe@acme.com as an editor and an admin");
  });

  it("refuses a developer who isn't an admin an admin", async () => {
    const input = { email: "zoe@acme.com", role: "viewer", admin: true };
    const { answer } = await run("omar@acme.com", "person.add", input);
    expect(answer).toEqual(
      failed("forbidden", "Only an admin makes someone an admin or takes it away."),
    );
  });

  it("refuses a group the file lacks", async () => {
    const input = { email: "zoe@acme.com", role: "viewer", groups: ["brand"] };
    const { answer } = await run("omar@acme.com", "person.add", input);
    expect(answer).toEqual(failed("not_found", "access.yaml has no group brand."));
  });

  it("refuses someone listed already", async () => {
    const { answer } = await run("omar@acme.com", "person.add", {
      email: "li@acme.com",
      role: "viewer",
    });
    expect(answer).toEqual(failed("conflict", "access.yaml already lists li@acme.com."));
  });

  it("refuses an editor", async () => {
    const { answer } = await run("li@acme.com", "person.add", {
      email: "zoe@acme.com",
      role: "viewer",
    });
    expect(answer).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("person.change", () => {
  it("lets a developer change someone's role", async () => {
    const input = { email: "sam@acme.com", role: "editor" };
    const { dir, answer } = await run("omar@acme.com", "person.change", input);
    expect(answer).toMatchObject({ ok: true, result: { email: "sam@acme.com", role: "editor" } });
    expect((await logOf(dir))[0]).toBe("omar@acme.com: Make sam@acme.com an editor");
  });

  it("lets an admin take admin from another admin", async () => {
    const input = { email: "nia@acme.com", admin: false };
    const { dir, answer } = await run("maya@acme.com", "person.change", input);
    expect(answer).toMatchObject({ ok: true, result: { admin: false } });
    expect((await logOf(dir))[0]).toBe("maya@acme.com: Take admin from nia@acme.com");
  });

  it("refuses a developer who isn't an admin a change to an admin", async () => {
    const input = { email: "maya@acme.com", role: "viewer" };
    const { answer } = await run("omar@acme.com", "person.change", input);
    expect(answer).toEqual(
      failed("forbidden", "maya@acme.com is an admin. Only an admin changes one."),
    );
  });

  it("refuses a change to oneself", async () => {
    const input = { email: "MAYA@acme.com", admin: false };
    const { answer } = await run("maya@acme.com", "person.change", input);
    expect(answer).toEqual(
      failed(
        "forbidden",
        "Nobody changes their own role or admin flag, or removes themselves. Ask another admin.",
      ),
    );
  });

  it("refuses a change that sets nothing", async () => {
    const { answer } = await run("maya@acme.com", "person.change", {
      email: "sam@acme.com",
    });
    expect(answer).toEqual(failed("invalid_input", "person.change needs a role, admin, or both."));
  });
});

describe("tokens left from an earlier listing", () => {
  it("are revoked when person.add lists the address again after a hand edit removed it", async () => {
    const dir = await clientRepo(true);
    const tokens = memoryStore();
    // A token made while zoe@acme.com was listed, before someone took her off by hand.
    await tokens.create("zoe@acme.com", "Old laptop", 90);
    await tokens.create("sam@acme.com", "Laptop", 90);
    const as = { ...contextIn(dir, "omar@acme.com", fake.cube), tokens };
    await runAccess("person.add", { email: "Zoe@acme.com", role: "viewer" }, as);
    expect((await tokens.list()).map(({ owner }) => owner)).toEqual(["sam@acme.com"]);
  });

  it("stay when a change keeps everyone listed", async () => {
    const dir = await clientRepo(true);
    const tokens = memoryStore();
    await tokens.create("sam@acme.com", "Laptop", 90);
    const as = { ...contextIn(dir, "maya@acme.com", fake.cube), tokens };
    await runAccess("person.change", { email: "sam@acme.com", role: "editor" }, as);
    await expect(tokens.list()).resolves.toHaveLength(1);
  });
});

describe("person.remove", () => {
  it("takes the person off, so they can't use Dipper", async () => {
    const { dir, answer } = await run("omar@acme.com", "person.remove", {
      email: "sam@acme.com",
    });
    expect(answer).toMatchObject({ ok: true, result: { email: "sam@acme.com" } });
    expect((await logOf(dir))[0]).toBe("omar@acme.com: Remove sam@acme.com");
    const text = await accessIn(dir);
    expect(() => findPerson(text, "sam@acme.com")).toThrow("isn't listed in access.yaml");
  });

  it("revokes their API tokens, so adding them back brings none back", async () => {
    const dir = await clientRepo(true);
    const tokens = memoryStore();
    await tokens.create("sam@acme.com", "Laptop", 90);
    await tokens.create("maya@acme.com", "Maya's", 90);
    const as = { ...contextIn(dir, "omar@acme.com", fake.cube), tokens };
    await runAccess("person.remove", { email: "sam@acme.com" }, as);
    expect((await tokens.list()).map(({ owner }) => owner)).toEqual(["maya@acme.com"]);

    await runAccess("person.add", { email: "sam@acme.com", role: "viewer" }, as);
    await expect(tokens.list("sam@acme.com")).resolves.toEqual([]);
  });

  it("refuses to remove oneself", async () => {
    const { answer } = await run("omar@acme.com", "person.remove", {
      email: "omar@acme.com",
    });
    expect(answer).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
