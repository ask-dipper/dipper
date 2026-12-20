import { describe, expect, it } from "bun:test";
import { commandsFor } from "@dipper/core";
import { workspaceBackend } from "./context.ts";

function profileWith(sandbox?: boolean) {
  return {
    email: "dev@acme.com",
    admin: true,
    support: false,
    role: "developer",
    groups: ["everyone"],
    timezone: "America/New_York",
    web: true,
    dagster: true,
    lakeMoves: false,
    estimates: false,
    ...(sandbox === undefined ? {} : { sandbox }),
  };
}

async function commandNamesFor(sandbox?: boolean): Promise<string[]> {
  const backend = workspaceBackend({
    check: async () => Promise.resolve(),
    post: async () => Promise.resolve(profileWith(sandbox)),
  });
  const context = await backend.contextOf("dev@acme.com");
  return commandsFor(context).map(({ name }) => name);
}

describe("workspaceBackend remote sandbox capability", () => {
  it("keeps sandbox commands when an older workspace omits sandbox from __profile", async () => {
    const names = await commandNamesFor(undefined);
    expect(names).toContain("code.run");
    expect(names).toContain("stats.trend");
  });

  it("hides sandbox commands when __profile reports sandbox: false", async () => {
    const names = await commandNamesFor(false);
    expect(names).not.toContain("code.run");
    expect(names).not.toContain("stats.trend");
  });

  it("keeps sandbox commands when __profile reports sandbox: true", async () => {
    const names = await commandNamesFor(true);
    expect(names).toContain("code.run");
    expect(names).toContain("stats.trend");
  });
});
