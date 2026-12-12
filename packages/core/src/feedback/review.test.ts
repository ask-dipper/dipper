import { describe, expect, it } from "bun:test";
import { reviewSince, reviewText } from "./review.ts";
import type { Review } from "./feedback.ts";

const LIST: Review = {
  ratings: [
    {
      at: "2026-11-11T15:00:00.000Z",
      person: "sam@acme.com",
      conversation: "c1",
      answer: 0,
      rating: "down",
      comment: 'Wrong "week".',
    },
    {
      at: "2026-11-12T09:30:00.000Z",
      person: "maya@acme.com",
      conversation: "c2",
      answer: 2,
      rating: "up",
      comment: null,
    },
  ],
  gaps: [
    {
      at: "2026-11-12T10:00:00.000Z",
      person: "sam@acme.com",
      conversation: "c3",
      call: "call-1",
      missing: "No measure for returns by reason.",
    },
  ],
};

describe("feedback review", () => {
  it("starts the days asked for back from now", () => {
    expect(reviewSince(30, new Date("2026-11-18T12:00:00Z"))).toBe("2026-10-19T12:00:00.000Z");
  });

  it("prints each rating with its comment, then the gaps, naming the conversation", () => {
    expect(reviewText(LIST, "2026-10-19T12:00:00.000Z")).toBe(
      [
        "Feedback since 2026-10-19 12:00 (UTC), from the review list.",
        "  2026-11-11 15:00  down  sam@acme.com  conversation c1, answer 1",
        '    "Wrong \\"week\\"."',
        "  2026-11-12 09:30  up    maya@acme.com  conversation c2, answer 3",
        "  2026-11-12 10:00  gap   sam@acme.com  conversation c3",
        "    No measure for returns by reason.",
      ].join("\n"),
    );
  });

  it("says when there is nothing to review", () => {
    expect(reviewText({ ratings: [], gaps: [] }, "2026-10-19T12:00:00.000Z")).toContain(
      "Nothing to review.",
    );
  });
});
