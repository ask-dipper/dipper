import { crashSite, markCrash, version } from "@dipper/core";
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { reportError, withRequestId } from "./log.ts";

/** A logged line that says where an error came from. */
const Line = Type.Object({ at: Type.String(), reference: Type.String() });

const lines: string[] = [];
let written: { readonly mockRestore: () => void };
beforeEach(() => {
  lines.length = 0;
  written = spyOn(process.stderr, "write").mockImplementation((text) => {
    lines.push(String(text));
    return true;
  });
});
afterEach(() => {
  written.mockRestore();
});

it("logs where an error came from, its command and reference, and never its message", () => {
  const error = new TypeError("ana@example.com");
  markCrash("query.run", error);
  withRequestId("r1", () => {
    reportError("mcp_failed", error);
  });
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain("ana@example.com");
  const line = Value.Parse(Line, JSON.parse(lines[0] ?? ""));
  expect(line).toMatchObject({
    level: "error",
    event: "mcp_failed",
    request_id: "r1",
    error: "TypeError",
    release: version,
    command: "query.run",
    ...crashSite(error),
  });
  expect(line.at).toMatch(/^packages\/server\/src\/telemetry\/log\.test\.ts:\d+/u);
});
