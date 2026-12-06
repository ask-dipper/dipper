// context.get and context.publish over made-up client repos.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import {
  clientRepo,
  clientRepoWith,
  contextIn,
  failed,
  logOf,
  supportContext,
} from "./client-repo.ts";

const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const as = (email: string, repoDir: string) => contextIn(repoDir, email, cube);
const TEXT = "Acme sells outdoor apparel online and through wholesale stockists.";

describe("context.get", () => {
  it("returns null where the brand has no context.md", async () => {
    const repoDir = await clientRepo(false);
    await expect(runCommand("context.get", {}, as("sam@acme.com", repoDir))).resolves.toEqual({
      ok: true,
      result: { text: null, warnings: [] },
    });
  });
});

describe("context.publish", () => {
  it("writes context.md and commits as the admin, and context.get reads it back", async () => {
    const repoDir = await clientRepo(true);
    const published = await runCommand(
      "context.publish",
      { text: TEXT },
      as("maya@acme.com", repoDir),
    );
    expect(published).toEqual({ ok: true, result: { text: `${TEXT}\n`, warnings: [] } });
    await expect(readFile(join(repoDir, "context.md"), "utf8")).resolves.toBe(`${TEXT}\n`);
    await expect(logOf(repoDir)).resolves.toEqual([
      "maya@acme.com: Change the brand context",
      "setup@acme.com: Start",
    ]);
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
    await expect(runCommand("context.get", {}, as("sam@acme.com", repoDir))).resolves.toEqual({
      ok: true,
      result: { text: `${TEXT}\n`, warnings: [] },
    });
  });

  it("saves text with numbers in it, and warns about them", async () => {
    const repoDir = await clientRepo(false);
    const text = `${TEXT} Wholesale is 40% of revenue.\n`;
    await expect(
      runCommand("context.publish", { text }, as("nia@acme.com", repoDir)),
    ).resolves.toMatchObject({
      ok: true,
      result: { text, warnings: [expect.stringContaining('"40%"')] },
    });
  });

  it("runs for an admin with write-scoped MCP", async () => {
    const repoDir = await clientRepo(false);
    await expect(
      runCommand(
        "context.publish",
        { text: TEXT },
        {
          ...as("nia@acme.com", repoDir),
          surface: { name: "mcp", scope: "write" },
        },
      ),
    ).resolves.toEqual({ ok: true, result: { text: `${TEXT}\n`, warnings: [] } });
  });

  it("keeps contact details when a model tries to publish a masked copy", async () => {
    const original = "Contact support@brand.example.\n";
    const repoDir = await clientRepoWith("context.md", original, true);
    const admin = as("maya@acme.com", repoDir);
    const chat = { ...admin, surface: { name: "chat" as const } };
    await expect(runCommand("context.get", {}, chat)).resolves.toEqual({
      ok: true,
      result: { text: "Contact [email].\n", warnings: [] },
    });
    const input = { text: "For help, contact [email]." };
    await expect(runCommand("context.publish", input, chat)).resolves.toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    await expect(readFile(join(repoDir, "context.md"), "utf8")).resolves.toBe(original);
    await expect(logOf(repoDir)).resolves.toHaveLength(2);
    await expect(
      runCommand("context.publish", { text: "Help: support@brand.example." }, admin),
    ).resolves.toMatchObject({ ok: true });
  });

  it("refuses developers and support accounts before checking input", async () => {
    const repoDir = await clientRepo(false);
    const denied = failed("forbidden", "context.publish is for admins only.");
    for (const context of [as("omar@acme.com", repoDir), supportContext(repoDir, cube)]) {
      await expect(runCommand("context.publish", {}, context)).resolves.toEqual(denied);
      await expect(runCommand("context.publish", { text: TEXT }, context)).resolves.toEqual(denied);
    }
  });
});
