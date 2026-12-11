// The built-in skills on skill.list and skill.get (concept/skills.md#built-in-skills): each listed
// only to people who may run it, switched off by dipper.config.yaml, and replaced by a client
// skill of the same name.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
    const everyone = [
      "dipper-101 (built-in)",
      "my-data (built-in)",
      "why-did-this-change (built-in)",
    ];
    // sam is a viewer, li an editor, nia a viewer and an admin. build-app is for people who may
    // draft apps, which an admin with the viewer role may not.
    await expect(listed(repoDir, "sam@acme.com")).resolves.toEqual(everyone);
    await expect(listed(repoDir, "li@acme.com")).resolves.toEqual([
      "build-app (built-in)",
      ...everyone,
    ]);
    await expect(listed(repoDir, "nia@acme.com")).resolves.toEqual([
      ...everyone.slice(0, 2),
      "set-up-dipper (built-in)",
      everyone[2],
    ]);
  });

  it.each(["build-a-cube", "build-a-mart"])(
    "offers %s to builders in chat and hands an external agent back to Dipper",
    async (name) => {
      const repoDir = await clientRepo(false);
      const developer = contextIn(repoDir, "omar@acme.com", cube);
      const viewer = contextIn(repoDir, "sam@acme.com", cube);
      await expect(listed(repoDir, "omar@acme.com")).resolves.toContain(`${name} (built-in)`);
      await expect(runCommand("skill.get", { name }, developer)).resolves.toMatchObject({
        ok: true,
        result: { name, kind: "built-in", file: `dipper:skills/${name}/SKILL.md` },
      });
      await expect(
        runCommand("skill.get", { name }, supportContext(repoDir, cube)),
      ).resolves.toMatchObject({ ok: true });
      await expect(runCommand("skill.get", { name }, viewer)).resolves.toEqual(
        failed("not_found", `There is no skill named ${name}.`),
      );
      await expect(
        runCommand(
          "skill.get",
          { name },
          { ...developer, surface: { name: "mcp", scope: "write" } },
        ),
      ).resolves.toEqual(
        failed(
          "forbidden",
          `Run /${name} in Dipper chat, which drafts and checks the models and cubes.`,
        ),
      );
      // The developer profile has the commands the skill drafts and checks with.
      await expect(
        runCommand(
          "skill.get",
          { name },
          { ...developer, surface: { name: "mcp", scope: "write", profile: "developer" } },
        ),
      ).resolves.toMatchObject({ ok: true });
    },
  );

  it("lets a viewer admin run set-up-dipper but list, not save, events and terms", async () => {
    const repoDir = await clientRepo(false);
    const context = contextIn(repoDir, "nia@acme.com", cube);
    await expect(
      runCommand("skill.get", { name: "set-up-dipper" }, context),
    ).resolves.toMatchObject({ ok: true });
    for (const group of ["event", "term"]) {
      await expect(runCommand("command.list", { group }, context)).resolves.toMatchObject({
        ok: true,
        result: { commands: [{ name: `${group}.list` }] },
      });
    }
  });

  it("loads a built-in skill's steps from Dipper, and hides one the person may not run", async () => {
    const repoDir = await clientRepo(false);
    const get = async (name: string, email: string) =>
      runCommand("skill.get", { name }, contextIn(repoDir, email, cube));
    await expect(get("my-data", "sam@acme.com")).resolves.toMatchObject({
      ok: true,
      result: { name: "my-data", kind: "built-in", file: "dipper:skills/my-data/SKILL.md" },
    });
    await expect(get("set-up-dipper", "sam@acme.com")).resolves.toEqual(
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
    await expect(listed(repoDir, "sam@acme.com")).resolves.toEqual([
      "my-data (built-in)",
      "why-did-this-change (built-in)",
    ]);
    await expect(
      runCommand("skill.get", { name: "dipper-101" }, contextIn(repoDir, "sam@acme.com", cube)),
    ).resolves.toEqual(failed("not_found", "There is no skill named dipper-101."));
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
    await expect(listed(repoDir, "sam@acme.com")).resolves.toContain("my-data (client)");
    await expect(listed(repoDir, "sam@acme.com")).resolves.not.toContain("my-data (built-in)");
    await expect(
      runCommand("skill.get", { name: "my-data" }, contextIn(repoDir, "sam@acme.com", cube)),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        kind: "client",
        file: "skills/my-data/SKILL.md",
        instructions: "1. Show the areas.",
      },
    });
  });
});
