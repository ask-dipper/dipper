import { describe, expect, it } from "bun:test";
import { at, entryWith, listAt, numberAt, textAt } from "./read.ts";

describe("reading a command's result", () => {
  const result = { check: { run: { status: "succeeded" }, rows: "12" }, loads: [{ name: "a" }] };

  it("follows a path of keys, and stops where the result holds something else", () => {
    expect(at(result, "check", "run", "status")).toBe("succeeded");
    expect(at(result, "check", "missing", "status")).toBeUndefined();
    expect(at("text", "length")).toBeUndefined();
  });

  it("reads text, lists, and numbers only where the value is one", () => {
    expect(textAt(result, "check", "run", "status")).toBe("succeeded");
    expect(textAt(result, "check", "run")).toBeUndefined();
    expect(listAt(result, "loads")).toHaveLength(1);
    expect(listAt(result, "check")).toEqual([]);
    expect(numberAt({ rows: 3 }, "rows")).toBe(3);
    expect(numberAt(result, "check", "rows")).toBe(12);
    expect(numberAt({ rows: "" }, "rows")).toBeUndefined();
    expect(numberAt({ rows: "many" }, "rows")).toBeUndefined();
  });

  it("finds a list's entry by a field", () => {
    expect(entryWith(listAt(result, "loads"), "name", "a")).toEqual({ name: "a" });
    expect(entryWith(listAt(result, "loads"), "name", "b")).toBeUndefined();
  });
});
