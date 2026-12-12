// The tool guidance section (concept/agent-runtime.md#how-the-agent-sees-commands): each typed
// tool's command says when to reach for it, so the prompt can't fall behind the commands.
import { commands } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { sharedRepoAndCube, systemText } from "../test/fixture-hooks.ts";
import { TYPED_COMMANDS, toolName } from "../command-runtime/command-names.ts";
import { toolGuidance } from "../tools/commands.ts";

const shared = sharedRepoAndCube();

describe("the tool guidance section", () => {
  it("has a line for every typed tool, from its command", () => {
    const lines = toolGuidance().split("\n");
    expect(lines.map((line) => line.split(": ")[0])).toEqual(["discover", "query_run"]);
    for (const name of TYPED_COMMANDS) {
      const guidance = commands.find((command) => command.name === name)?.guidance;
      expect(toolGuidance()).toContain(`${toolName(name)}: ${guidance ?? "(no guidance)"}`);
    }
  });

  it("is sent to the AI model in its own section", async () => {
    const system = await systemText(shared);
    expect(system).toContain("<tool-guidance>");
    expect(system).toContain("query_run: ");
  });
});
