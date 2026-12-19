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
    const everyone: [string, string, string, string] = [
      "dipper-101 (built-in)",
      "my-data (built-in)",
      "review-context (built-in)",
      "why-did-this-change (built-in)",
    ];
    // sam is a viewer, li an editor, nia a viewer and an admin. build-app is for people who may
    // draft apps, which an admin with the viewer role may not.
    expect(await listed(repoDir, "sam@acme.com")).toEqual(everyone);
    expect(await listed(repoDir, "li@acme.com")).toEqual(["build-app (built-in)", ...everyone]);
    expect(await listed(repoDir, "nia@acme.com")).toEqual([
      ...everyone.slice(0, 3),
      "set-up-dipper (built-in)",
      everyone[3],
    ]);
  });

  it.each(["build-a-cube", "build-a-mart", "shopify-sales"])(
    "offers %s to builders in chat and hands an external agent back to Dipper",
    async (name) => {
      const repoDir = await clientRepo(false);
      const developer = contextIn(repoDir, "omar@acme.com", cube);
      const viewer = contextIn(repoDir, "sam@acme.com", cube);
      expect(await listed(repoDir, "omar@acme.com")).toContain(`${name} (built-in)`);
      expect(await runCommand("skill.get", { name }, developer)).toMatchObject({
        ok: true,
        result: { name, kind: "built-in", file: `dipper:skills/${name}/SKILL.md` },
      });
      expect(await runCommand("skill.get", { name }, supportContext(repoDir, cube))).toMatchObject({
        ok: true,
      });
      expect(await runCommand("skill.get", { name }, viewer)).toEqual(
        failed("not_found", `There is no skill named ${name}.`),
      );
      expect(
        await runCommand(
          "skill.get",
          { name },
          { ...developer, surface: { name: "mcp", scope: "write" } },
        ),
      ).toEqual(
        failed(
          "forbidden",
          `Run /${name} in Dipper chat, which drafts and checks the models and cubes.`,
        ),
      );
      // The developer profile has the commands the skill drafts and checks with.
      expect(
        await runCommand(
          "skill.get",
          { name },
          { ...developer, surface: { name: "mcp", scope: "write", profile: "developer" } },
        ),
      ).toMatchObject({ ok: true });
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
    expect(await get("my-data", "sam@acme.com")).toMatchObject({
      ok: true,
      result: { name: "my-data", kind: "built-in", file: "dipper:skills/my-data/SKILL.md" },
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
      "timezone: America/New_York\nskills: { off: [dipper-101] }\n",
    );
    expect(await listed(repoDir, "sam@acme.com")).toEqual([
      "my-data (built-in)",
      "review-context (built-in)",
      "why-did-this-change (built-in)",
    ]);
    expect(
      await runCommand(
        "skill.get",
        { name: "dipper-101" },
        contextIn(repoDir, "sam@acme.com", cube),
      ),
    ).toEqual(failed("not_found", "There is no skill named dipper-101."));
  });
});

describe("a client skill with a built-in skill's name", () => {
  it("replaces the built-in one, and is listed as the client's", async () => {
    const repoDir = await clientRepo(false);
    await mkdir(join(repoDir, "skills", "my-data"), { recursive: true });
    await writeFile(
      join(repoDir, "skills", "my-data", "SKILL.md"),
      "---\nname: my-data\ndescription: Acme's own tour of its data.\n---\n1. Show the areas.\n",
    );
    expect(await listed(repoDir, "sam@acme.com")).toContain("my-data (client)");
    expect(await listed(repoDir, "sam@acme.com")).not.toContain("my-data (built-in)");
    expect(
      await runCommand("skill.get", { name: "my-data" }, contextIn(repoDir, "sam@acme.com", cube)),
    ).toMatchObject({
      ok: true,
      result: {
        kind: "client",
        file: "skills/my-data/SKILL.md",
        instructions: "1. Show the areas.",
      },
    });
  });
});
