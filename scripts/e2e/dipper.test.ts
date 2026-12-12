import { describe, expect, it } from "bun:test";
import { dipper, replyOf } from "./dipper.ts";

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

it("never sends a source key through the CLI or a non-fixture sign-in", async () => {
  const answer = await dipper({
    as: "anyone@example.invalid",
    command: "source.key.set",
    input: { source: "fixture", values: { token: "synthetic-form-value" } },
  });
  expect(answer).toMatchObject({ ok: false, code: "fixture_only" });
  expect(JSON.stringify(answer)).not.toContain("synthetic-form-value");
});
