// The commands sections (concept/agent-runtime.md#how-the-agent-sees-commands): the name of each
// command the person may run, so the AI model picks from names it can see.
import { commands, commandSummary } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { sharedRepoAndCube, systemText } from "../test/fixture-hooks.ts";
import { TYPED_COMMANDS } from "../command-runtime/command-names.ts";

const shared = sharedRepoAndCube();

/** The commands section and every command set's, as the AI model is sent them. */
async function section(): Promise<string> {
  const system = await systemText(shared);
  return [...system.matchAll(/<commands(?:-[a-z]+)?>(.*?)<\/commands/g)]
    .map((match) => match[1] ?? "")
    .join("");
}

describe("the commands section", () => {
  it("names each command the person may run, without its description", async () => {
    const system = await systemText(shared);
    expect(system).toContain("<commands>");
    expect(await section()).toMatch(/Commands: [a-z_.]+(, [a-z_.]+)*/);
    expect(await section()).toContain("alert.create");
    expect(await section()).toContain("event.list");
    const alertCreate = commands.find(({ name }) => name === "alert.create");
    expect(alertCreate).toBeDefined();
    expect(system).not.toContain(alertCreate === undefined ? "" : commandSummary(alertCreate));
    expect(system).not.toContain("<command-groups>");
  });

  it("leaves out what the person's role can't run", async () => {
    // Sam is a viewer, and app.set needs an editor.
    expect(await section()).not.toMatch(/\bapp\.set\b/);
  });

  it("leaves the typed tools to their own tool descriptions", async () => {
    const names = (await section()).split(/[^a-z_.]+/);
    expect(names).toContain("alert.create");
    for (const name of TYPED_COMMANDS) {
      expect(names).not.toContain(name);
    }
  });
});
