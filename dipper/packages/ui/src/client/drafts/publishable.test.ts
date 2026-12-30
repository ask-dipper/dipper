import { expect, it } from "bun:test";
import { draftView } from "../../../test/client/fake-api.ts";
import { publishable } from "./review.tsx";

it("publishes a new app that is still empty, and no draft of a published app without changes", () => {
  const view = draftView({ id: "reach", title: "Reach", layout: [] });
  const change = { id: "1", by: "omar@acme.com", at: view.createdAt, summary: "Rename" };
  expect(publishable({ ...view, published: false, changes: [] })).toBe(true);
  expect(publishable({ ...view, published: true, changes: [] })).toBe(false);
  expect(publishable({ ...view, published: true, changes: [change] })).toBe(true);
});
