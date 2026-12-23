import Type from "typebox";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { findPerson } from "./access/access.ts";
import { defineCommand, type Context } from "./command.ts";
import { CommandError } from "./errors.ts";
import { runCommand } from "./registry.ts";

const ACCESS = "people:\n  - { email: sam@acme.com, role: viewer }\n";
const context: Context = {
  person: findPerson(ACCESS, "sam@acme.com"),
  cube: { apiUrl: "http://localhost:1", secret: "test" },
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir: "/nowhere",
  now: () => new Date("2026-11-18T12:00:00Z"),
  surface: { name: "cli", via: "process", scope: "write" },
};

type Run = (text: string) => Promise<string>;

function echo(role: "viewer" | "editor", run: Run) {
  return defineCommand({
    name: "test.echo",
    description: "Returns its input.",
    input: Type.Object({ text: Type.String() }, { additionalProperties: false }),
    output: Type.String(),
    effects: "read",
    role,
    run: async ({ text }) => ({ result: await run(text) }),
  });
}

describe("defineCommand", () => {
  it("runs the command and wraps its result", async () => {
    const run = vi.fn<Run>().mockResolvedValue("hi");
    expect(await echo("viewer", run).execute({ text: "hi" }, context)).toEqual({
      ok: true,
      result: "hi",
    });
    expect(run).toHaveBeenCalledWith("hi");
  });

  it("refuses a caller below the command's role before checking input", async () => {
    const run = vi.fn<Run>();
    expect(await echo("editor", run).execute("not even an object", context)).toEqual({
      ok: false,
      error: { code: "forbidden", message: "test.echo needs the editor role or higher." },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses input that fails the schema and says why", async () => {
    const run = vi.fn<Run>();
    const envelope = await echo("viewer", run).execute({ text: 1 }, context);
    expect(envelope).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(envelope)).toContain("/text");
    expect(run).not.toHaveBeenCalled();
  });

  it("names the keys the input takes when a key is wrong", async () => {
    const envelope = await echo("viewer", vi.fn<Run>()).execute({ words: "hi" }, context);
    expect(envelope).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(envelope)).toContain("test.echo's input takes text (required).");
  });

  it("turns an expected failure into a failure envelope", async () => {
    const run = vi.fn<Run>().mockRejectedValue(new CommandError("upstream", "Down."));
    expect(await echo("viewer", run).execute({ text: "hi" }, context)).toEqual({
      ok: false,
      error: { code: "upstream", message: "Down." },
    });
  });

  it("lets an unexpected error through, so a bug isn't reported as a failed request", async () => {
    const run = vi.fn<Run>().mockRejectedValue(new Error("Bug."));
    expect(
      (await rejectionOf(echo("viewer", run).execute({ text: "hi" }, context))).message,
    ).toMatch("Bug.");
  });
});

describe("a command only a support account may run", () => {
  const SUPPORT = "people:\n  - { email: support@dipper.dev, role: viewer, support: true }\n";
  const support = { ...context, person: findPerson(SUPPORT, "support@dipper.dev") };
  const only = (role: "viewer" | "editor", run: Run) =>
    defineCommand({
      name: "test.support",
      description: "Returns its input.",
      input: Type.Object({ text: Type.String() }, { additionalProperties: false }),
      output: Type.String(),
      effects: "external",
      role,
      support: true,
      run: async ({ text }) => ({ result: await run(text) }),
    });

  it("runs for a support account and refuses anyone else", async () => {
    const run = vi.fn<Run>().mockResolvedValue("hi");
    expect(await only("viewer", run).execute({ text: "hi" }, support)).toEqual({
      ok: true,
      result: "hi",
    });
    expect(await only("viewer", run).execute({ text: "hi" }, context)).toEqual({
      ok: false,
      error: { code: "forbidden", message: "test.support is for Dipper's support account." },
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("still needs the command's role", async () => {
    const run = vi.fn<Run>();
    expect(await only("editor", run).execute({ text: "hi" }, support)).toEqual({
      ok: false,
      error: { code: "forbidden", message: "test.support needs the editor role or higher." },
    });
  });
});

describe("runCommand", () => {
  it("checks query.run's input before calling Cube", async () => {
    const envelope = await runCommand("query.run", { measures: ["revenue; drop"] }, context);
    expect(envelope).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
