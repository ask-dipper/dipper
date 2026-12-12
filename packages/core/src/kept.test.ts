import { describe, expect, it } from "bun:test";
import { CommandError } from "./errors.ts";
import { kept } from "./kept.ts";

describe("what the stack's database keeps", () => {
  it("is the store where there is one", () => {
    const pins = { list: [] };
    expect(kept(pins, "Pins are")).toBe(pins);
  });

  it("is not set up where this Dipper has no database", () => {
    expect(() => {
      kept(undefined, "Pins are");
    }).toThrow(
      new CommandError(
        "not_set_up",
        "Pins are kept in the stack's database, and this Dipper has none set.",
      ),
    );
  });
});
