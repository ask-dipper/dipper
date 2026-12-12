// context.get and context.publish over made-up client repos.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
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
    expect(await runCommand("context.get", {}, as("sam@acme.com", repoDir))).toEqual({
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
    expect(await readFile(join(repoDir, "context.md"), "utf8")).toBe(`${TEXT}\n`);
    expect(await logOf(repoDir)).toEqual([
      "maya@acme.com: Change the brand context",
      "setup@acme.com: Start",
    ]);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
    expect(await runCommand("context.get", {}, as("sam@acme.com", repoDir))).toEqual({
      ok: true,
      result: { text: `${TEXT}\n`, warnings: [] },
    });
  });

  it("saves text with numbers in it, and warns about them", async () => {
    const repoDir = await clientRepo(false);
    const text = `${TEXT} Wholesale is 40% of revenue.\n`;
    expect(
      await runCommand("context.publish", { text }, as("nia@acme.com", repoDir)),
    ).toMatchObject({
      ok: true,
      result: { text, warnings: [expect.stringContaining('"40%"')] },
    });
  });

  it("runs for an admin with write-scoped MCP", async () => {
    const repoDir = await clientRepo(false);
    expect(
      await runCommand(
        "context.publish",
        { text: TEXT },
        {
          ...as("nia@acme.com", repoDir),
          surface: { name: "mcp", scope: "write" },
        },
      ),
    ).toEqual({ ok: true, result: { text: `${TEXT}\n`, warnings: [] } });
  });

  it("keeps contact details when a model tries to publish a masked copy", async () => {
    const original = "Contact support@brand.example.\n";
    const repoDir = await clientRepoWith("context.md", original, true);
    const admin = as("maya@acme.com", repoDir);
    const chat = { ...admin, surface: { name: "chat" as const } };
    expect(await runCommand("context.get", {}, chat)).toEqual({
      ok: true,
      result: { text: "Contact [email].\n", warnings: [] },
    });
    const input = { text: "For help, contact [email]." };
    expect(await runCommand("context.publish", input, chat)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await readFile(join(repoDir, "context.md"), "utf8")).toBe(original);
    expect(await logOf(repoDir)).toHaveLength(2);
    expect(
      await runCommand("context.publish", { text: "Help: support@brand.example." }, admin),
    ).toMatchObject({ ok: true });
  });

  it("refuses developers and support accounts before checking input", async () => {
    const repoDir = await clientRepo(false);
    const denied = failed("forbidden", "context.publish is for admins only.");
    for (const context of [as("omar@acme.com", repoDir), supportContext(repoDir, cube)]) {
      expect(await runCommand("context.publish", {}, context)).toEqual(denied);
      expect(await runCommand("context.publish", { text: TEXT }, context)).toEqual(denied);
    }
  });
});
