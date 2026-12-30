import { expect, it } from "bun:test";
import { shownAfter } from "./shown.ts";

const shown = (result: object) =>
  shownAfter(
    { tool: "memory.learn" },
    { ok: true, blocks: [JSON.stringify({ ok: true, result })], images: [] },
  );

it("keeps that a preference was saved, and never its words, which the person may have forgotten", () => {
  const receipt = {
    action: "added",
    category: "store",
    title: "Default storefront",
    value: "US",
    previousValue: null,
    revision: 1,
    at: "2026-11-01T00:00:00.000Z",
  };
  expect(shown({ saved: true, receipt })).toEqual({
    memory: { action: "added", category: "store", revision: 1 },
  });
  expect(shown({ saved: false, reason: "disabled" })).toEqual({});
});
