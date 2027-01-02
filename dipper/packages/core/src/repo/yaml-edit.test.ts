import { expect, it } from "bun:test";
import { withValues } from "./yaml-edit.ts";

const SHARED = "a: &quiet { from: 1 }\nb: *quiet\nc: 1\n";

it.each([
  ["takes out", undefined],
  ["replaces", { from: 2 }],
])("refuses a change that %s a value another setting uses by its anchor", (_what, value) => {
  const message: unknown = expect.stringContaining("*quiet");
  expect(() => withValues(SHARED, "client.yaml", new Map([["a", value]]))).toThrow(
    expect.objectContaining({ code: "conflict", message }),
  );
});

it("keeps an anchor and its alias through a change to something else", () => {
  expect(withValues(SHARED, "client.yaml", new Map([["c", 2]]))).toBe(
    SHARED.replace("c: 1", "c: 2"),
  );
});
