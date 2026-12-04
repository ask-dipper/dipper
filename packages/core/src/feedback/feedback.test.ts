// Feedback in memory, as a web server with no database keeps it.
import { expect, it } from "vitest";
import { memoryFeedback, type Feedback } from "./feedback.ts";

const UP: Feedback = {
  at: "2026-11-11T15:00:00.000Z",
  person: "sam@acme.com",
  conversation: "c1",
  answer: 2,
  rating: "up",
  comment: null,
};

it("keeps a person's ratings by conversation, in the answers' order", async () => {
  const store = memoryFeedback();
  await store.rate(UP);
  await store.rate({ ...UP, answer: 0, rating: "down", comment: "Wrong week." });
  await store.rate({ ...UP, conversation: "c2" });
  await store.rate({ ...UP, person: "maya@acme.com", rating: "down" });
  await expect(store.rated("sam@acme.com", "c1")).resolves.toEqual([
    { answer: 0, rating: "down" },
    { answer: 2, rating: "up" },
  ]);
});

it("replaces a rating when the person rates the same answer again", async () => {
  const store = memoryFeedback();
  await store.rate(UP);
  await store.rate({ ...UP, rating: "down", comment: "On second thought." });
  await expect(store.rated("sam@acme.com", "c1")).resolves.toEqual([{ answer: 2, rating: "down" }]);
  expect(store.all()).toEqual([{ ...UP, rating: "down", comment: "On second thought." }]);
});

it("keeps a gap once per call, and lists ratings and gaps from an instant on, oldest first", async () => {
  const store = memoryFeedback();
  const gap = {
    at: "2026-11-12T10:00:00.000Z",
    person: "sam@acme.com",
    conversation: "c1",
    call: "call-1",
    missing: "No measure for returns by reason.",
  };
  await store.reportGap(gap);
  await store.reportGap({ ...gap, missing: "Run again." });
  await store.reportGap({ ...gap, call: "call-0", at: "2026-11-10T10:00:00.000Z" });
  await store.rate({ ...UP, at: "2026-11-13T09:00:00.000Z", conversation: "c2" });
  await store.rate(UP);
  await expect(store.review("2026-11-11T00:00:00.000Z")).resolves.toEqual({
    ratings: [UP, { ...UP, at: "2026-11-13T09:00:00.000Z", conversation: "c2" }],
    gaps: [gap],
  });
});
