import { stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Surface } from "../command.ts";
import { commandsFor, commandsOn, runCommand } from "../registry.ts";
import { KEY, setUp } from "../test/sources.ts";

const otherSurfaces: Surface[] = [
  { name: "cli" },
  { name: "chat" },
  { name: "sandbox" },
  { name: "mcp", profile: "developer", scope: "write" },
  { name: "web", via: "token" },
  { name: "web", via: "render" },
  { name: "web", via: "picker" },
];

describe("saving a source key", () => {
  it.each(otherSurfaces)("never offers or accepts keys on %j", async (surface) => {
    const { context, settingsDir } = await setUp();
    const caller = { ...context, surface };
    const result = await runCommand("source.key.set", KEY, caller);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(KEY.values.api_key);
    expect(await rejectionOf(stat(join(settingsDir, "klaviyo.json")))).toMatchObject({
      code: "ENOENT",
    });
    expect(commandsOn(surface).map((command) => command.name)).not.toContain("source.key.set");
    expect(commandsFor(caller).map((command) => command.name)).not.toContain("source.key.set");
  });

  it("keeps the form available to signed-in developers", async () => {
    const { context } = await setUp();
    expect(commandsFor(context).map((command) => command.name)).toContain("source.key.set");
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
  });

  it("still checks the developer role in a signed-in session", async () => {
    const { context } = await setUp("li@acme.com");
    expect(commandsFor(context).map((command) => command.name)).not.toContain("source.key.set");
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
