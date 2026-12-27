import { expect, it } from "bun:test";
import { shownAfter } from "./shown.ts";

const tool = "context.assemble";
const NOTE = { kind: "note" as const, id: "n1", revision: "r1", author: "[email]" };
const READ = {
  text: "> Checkout was down. Ask [email].",
  subjects: [],
  sources: [NOTE],
  leftOut: [{ kind: "note", id: "n2", revision: "r2" }],
  more: true,
  unavailable: [],
};
const shown = (result: object, ok = true) =>
  shownAfter({ tool }, { ok, blocks: [JSON.stringify({ ok, result })], images: [] });

it("keeps what the agent read as it was given, masked, for the chat to list", () => {
  expect(shown(READ)).toEqual({
    context: { text: READ.text, sources: [NOTE], more: true },
  });
});

it("shows no card when nothing was found or the call failed", () => {
  expect(shown({ ...READ, sources: [] })).toEqual({});
  expect(shown(READ, false)).toEqual({});
  expect(
    shownAfter(
      { tool: "note.get" },
      { ok: true, blocks: [JSON.stringify({ ok: true, result: READ })], images: [] },
    ),
  ).toEqual({});
});
