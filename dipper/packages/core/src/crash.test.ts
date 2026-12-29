import { describe, expect, it } from "bun:test";
import { brokeReply, crashSite, markCrash } from "./crash.ts";
import { CommandError } from "./errors.ts";
import { version } from "./version.ts";

const HERE = /^packages\/core\/src\/crash\.test\.ts:\d+/u;

/** An error whose stack is the lines, as V8 writes one. */
function stacked(message: string, ...lines: string[]): Error {
  const error = new Error(message);
  error.stack = [`Error: ${message}`, ...lines.map((line) => `    at ${line}`)].join("\n");
  return error;
}

const root = new URL("../../../", import.meta.url);

describe("where an error came from", () => {
  it("names Dipper's own files and lines, and none of the message", () => {
    const { at } = crashSite(new TypeError("ana@example.com owes $4,000"));
    expect(at).toMatch(HERE);
    expect(at).not.toContain("ana@example.com");
  });

  it("reads Node's file addresses and leaves out other code", () => {
    const error = stacked(
      "Broke",
      `run (${root.href}packages/core/src/a.ts:12:3)`,
      `other (${root.href}node_modules/pg/lib/client.js:9:1)`,
      "elsewhere (file:///home/ana/packages/core/src/b.ts:1:1)",
      `async ${root.href}packages/server/src/c.ts:34:5`,
      "async Promise.all (index 0)",
    );
    expect(crashSite(error).at).toBe("packages/core/src/a.ts:12, packages/server/src/c.ts:34");
  });

  it("ignores a message that looks like a place in the code", () => {
    const fake = `Broke\n    at x (${root.href}packages/core/src/secret.ts:1:1)`;
    const real = `run (${root.href}packages/core/src/a.ts:12:3)`;
    expect(crashSite(stacked(fake, real)).at).toBe("packages/core/src/a.ts:12");
  });

  it("uses the cause when the error itself passed through none of Dipper's code", () => {
    const cause = stacked("Inner", `run (${root.href}packages/core/src/a.ts:12:3)`);
    const error = stacked("Outer", "node:internal/process/task_queues:105:5");
    error.cause = cause;
    expect(crashSite(error).at).toBe("packages/core/src/a.ts:12");
    cause.cause = error;
    cause.stack = "Error: Inner";
    expect(crashSite(error)).toEqual({});
  });

  it("says nothing about a thrown value that isn't an error", () => {
    expect(crashSite("ana@example.com")).toEqual({});
  });
});

describe("a command that broke", () => {
  it("keeps the innermost command and one reference", () => {
    const error = new Error("Broke");
    markCrash("query.run", error);
    const first = crashSite(error);
    markCrash("code.run", error);
    expect(crashSite(error)).toEqual(first);
    expect(first.command).toBe("query.run");
    expect(first.reference).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("marks no refusal", () => {
    const refusal = new CommandError("forbidden", "No.");
    markCrash("query.run", refusal);
    expect(crashSite(refusal).reference).toBeUndefined();
  });

  it("gives everyone the reference, and the support account the place and release too", () => {
    const error = new Error("Broke");
    markCrash("query.run", error);
    const { reference = "none", at = "none" } = crashSite(error);
    const forAnyone = brokeReply("query.run", error, { support: false }).error.message;
    expect(forAnyone).toContain(reference);
    expect(forAnyone).not.toContain(at);
    const forSupport = brokeReply("query.run", error, { support: true }).error.message;
    expect(forSupport).toContain(reference);
    expect(forSupport).toContain(at);
    expect(forSupport).toContain(version);
  });
});
