import { describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import type { TokenStore } from "../access/tokens.ts";
import { memoryStore } from "../test/tokens.ts";

const ACCESS = `people:
  - { email: maya@acme.com, role: viewer, admin: true }
  - { email: sam@acme.com, role: viewer }
`;

function contextAs(email: string, tokens?: TokenStore): Context {
  return testContext({
    person: findPerson(ACCESS, email),
    cube: { apiUrl: "http://localhost:1", secret: "test" },
    repoDir: "/nowhere",
    now: () => new Date("2026-11-18T12:00:00Z"),
    // Only someone signed in to the web app has a token store.
    ...(tokens === undefined ? {} : { surface: { name: "web", via: "session" }, tokens }),
  });
}

describe("token commands", () => {
  it("refuse lives other than 7, 30, or 90 days, and blank names", async () => {
    const store = memoryStore();
    const context = contextAs("sam@acme.com", store);
    for (const input of [
      { name: "Script", days: 365 },
      { name: "  ", days: 7 },
    ]) {
      await expect(runCommand("token.create", input, context)).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
    expect(store.days).toEqual([]);
  });

  it("list and revoke only the person's own tokens, unless the person is an admin", async () => {
    const store = memoryStore();
    await runCommand("token.create", { name: "Sam's", days: 7 }, contextAs("sam@acme.com", store));
    await runCommand(
      "token.create",
      { name: "Maya's", days: 7 },
      contextAs("maya@acme.com", store),
    );
    const sam = contextAs("sam@acme.com", store);
    await expect(runCommand("token.list", { everyone: true }, sam)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    await expect(runCommand("token.revoke", { id: "t2" }, sam)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    const maya = contextAs("maya@acme.com", store);
    await expect(runCommand("token.list", { everyone: true }, maya)).resolves.toMatchObject({
      ok: true,
      result: [{ owner: "sam@acme.com" }, { owner: "maya@acme.com" }],
    });
    await expect(runCommand("token.revoke", { id: "t1" }, maya)).resolves.toEqual({
      ok: true,
      result: { id: "t1" },
    });
    await expect(runCommand("token.list", {}, sam)).resolves.toEqual({ ok: true, result: [] });
  });
});
