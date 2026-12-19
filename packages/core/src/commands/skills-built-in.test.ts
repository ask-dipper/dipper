// The built-in skills on skill.list and skill.get (concept/skills.md#built-in-skills): each listed
// only to people who may run it, switched off by dipper.config.yaml, and replaced by a client
// skill of the same name.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, failed, supportContext } from "./client-repo.ts";

const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };

/** The names skill.list gives the person, with each one's kind. */
async function listed(repoDir: string, email: string): Promise<string[]> {
  const result = await runCommand("skill.list", {}, contextIn(repoDir, email, cube));
  if (!result.ok || !Array.isArray(result.result)) {
    throw new Error("skill.list failed.");
  }
  return result.result.map((each: unknown) =>
    typeof each === "object" && each !== null && "name" in each && "kind" in each
      ? `${String(each.name)} (${String(each.kind)})`
      : "?",
  );
}

describe("a client with no skills of its own", () => {
  it("lists the built-in skills, each only to people who may run it", async () => {
    const repoDir = await clientRepo(false);
    const everyone = ["review-context (built-in)"];
    for (const person of ["sam", "li", "omar"]) {
      expect(await listed(repoDir, `${person}@acme.com`)).toEqual(everyone);
    }
    expect(await listed(repoDir, "nia@acme.com")).toEqual([
      ...everyone,
      "set-up-dipper (built-in)",
    ]);
  });

  it.each(["dipper-101", "my-data", "why-did-this-change", "shopify-sales"])(
    "does not serve the retired %s skill even to support or developer connections",
    async (name) => {
      const repo = await clientRepo(false);
      const developer = contextIn(repo, "omar@acme.com", cube);
      for (const ctx of [
        supportContext(repo, cube),
        { ...developer, surface: { name: "mcp", scope: "write", profile: "developer" } as const },
      ]) {
        expect(await runCommand("skill.get", { name }, ctx)).toEqual(
          failed("not_found", `There is no skill named ${name}.`),
        );
      }
    },
  );

  it("lets a viewer admin run set-up-dipper but list, not save, events and terms", async () => {
    const repoDir = await clientRepo(false);
    const context = contextIn(repoDir, "nia@acme.com", cube);
    expect(await runCommand("skill.get", { name: "set-up-dipper" }, context)).toMatchObject({
      ok: true,
    });
    for (const group of ["event", "term"]) {
      expect(await runCommand("command.list", { group }, context)).toMatchObject({
        ok: true,
        result: { commands: [{ name: `${group}.list` }] },
      });
    }
  });

  it("loads a built-in skill's steps from Dipper, and hides one the person may not run", async () => {
    const repoDir = await clientRepo(false);
    const get = async (name: string, email: string) =>
      runCommand("skill.get", { name }, contextIn(repoDir, email, cube));
    expect(await get("review-context", "sam@acme.com")).toMatchObject({
      ok: true,
      result: {
        name: "review-context",
        kind: "built-in",
        file: "dipper:skills/review-context/SKILL.md",
      },
    });
    expect(await get("set-up-dipper", "sam@acme.com")).toEqual(
      failed("not_found", "There is no skill named set-up-dipper."),
    );
  });
});

describe("dipper.config.yaml", () => {
  it("switches a built-in skill off on every surface", async () => {
    const repoDir = await clientRepo(false);
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "timezone: America/New_York\nskills: { off: [review-context] }\n",
    );
    expect(await listed(repoDir, "sam@acme.com")).toEqual([]);
    expect(
      await runCommand(
        "skill.get",
        { name: "review-context" },
        contextIn(repoDir, "sam@acme.com", cube),
      ),
    ).toEqual(failed("not_found", "There is no skill named review-context."));
  });
});

describe("a client skill with a built-in skill's name", () => {
  it("replaces the built-in one, and is listed as the client's", async () => {
    const repoDir = await clientRepo(false);
    await mkdir(join(repoDir, "skills", "review-context"), { recursive: true });
    await writeFile(
      join(repoDir, "skills", "review-context", "SKILL.md"),
      "---\nname: review-context\ndescription: Acme's own context review.\n---\n1. Show the areas.\n",
    );
    expect(await listed(repoDir, "sam@acme.com")).toContain("review-context (client)");
    expect(await listed(repoDir, "sam@acme.com")).not.toContain("review-context (built-in)");
    expect(
      await runCommand(
        "skill.get",
        { name: "review-context" },
        contextIn(repoDir, "sam@acme.com", cube),
      ),
    ).toMatchObject({
      ok: true,
      result: {
        kind: "client",
        file: "skills/review-context/SKILL.md",
        instructions: "1. Show the areas.",
      },
    });
  });
});
