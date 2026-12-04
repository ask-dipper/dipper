import { describe, expect, it } from "vitest";
import { replyOf } from "./dipper.ts";

describe("reading what the CLI printed", () => {
  it("returns a passed command's result", () => {
    expect(replyOf(JSON.stringify({ ok: true, result: { loads: [] } }), "")).toEqual({
      ok: true,
      result: { loads: [] },
    });
  });

  it("returns a failed command's code and message", () => {
    const printed = JSON.stringify({ ok: false, error: { code: "forbidden", message: "No." } });
    expect(replyOf(printed, "")).toEqual({ ok: false, code: "forbidden", message: "No." });
  });

  it("quotes what was printed when it isn't an envelope", () => {
    expect(replyOf("", "dipper: DIPPER_REPO is not set")).toEqual({
      ok: false,
      code: "no_envelope",
      message: "dipper: DIPPER_REPO is not set",
    });
    expect(replyOf("", "")).toMatchObject({ message: "It printed nothing." });
    expect(replyOf(JSON.stringify({ odd: true }), "")).toMatchObject({ code: "no_envelope" });
  });
});
