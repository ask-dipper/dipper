import { expect, it } from "bun:test";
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

// An older workspace omits sandbox from its profile.
it.each([
  [undefined, true],
  [false, false],
  [true, true],
])(
  "with a workspace whose sandbox is %p, lists the sandbox commands: %p",
  async (sandbox, lists) => {
    const names = await commandNamesFor(sandbox);
    expect(names.includes("code.run")).toBe(lists);
    expect(names.includes("function.run")).toBe(lists);
  },
);

it("learns from the workspace that a publish shows data to more people", async () => {
  const backend = workspaceBackend({
    check: async () => Promise.resolve(),
    post: async (path) =>
      Promise.resolve(
        path === "__shown" ? { summary: "Changes it.", widens: true } : profileWith(),
      ),
  });
  const context = await backend.contextOf("dev@acme.com");
  expect(await context.preview("draft.publish", {})).toMatchObject({ widens: true });
});
