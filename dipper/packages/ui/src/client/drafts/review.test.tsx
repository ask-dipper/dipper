import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { draftView } from "../../../test/client/fake-api.ts";
import { publishable, Review } from "./review.tsx";

it("asks once more before it discards the draft", () => {
  const view = draftView({ id: "reach", title: "Reach", layout: [] });
  const done: string[] = [];
  const log = (what: string) => () => {
    done.push(what);
  };
  const draw = (busy: boolean, count: number, records?: string) => (
    <Review
      view={{
        ...view,
        ...(records === undefined ? {} : { discard: { tables: [], says: records } }),
        changes: Array.from({ length: count }, (_, i) => ({
          id: String(i),
          by: "omar@acme.com",
          at: view.createdAt,
          summary: `Change ${String(i)}`,
        })),
      }}
      title="Reach"
      timezone="America/New_York"
      actions={{
        busy,
        problem: undefined,
        undo: log("undo"),
        undoLast: log("undoLast"),
        edit: async () => Promise.resolve(),
        publish: log("publish"),
        discard: log("discard"),
      }}
      onClose={log("close")}
    />
  );
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const { rerender } = render(draw(false, 1));
  fireEvent.click(button("Discard draft…"));
  expect(screen.getByText("Drop the change?")).toBeTruthy();
  fireEvent.click(button("Keep"));
  expect(done).toEqual([]);
  rerender(draw(false, 3));
  fireEvent.click(button("Discard draft…"));
  expect(screen.getByText("Drop all 3 changes?")).toBeTruthy();
  fireEvent.click(button("Discard"));
  expect(done).toEqual(["discard"]);
  const says = "This draft has 2 records in cards. Discarding keeps them for 30 days.";
  expect(screen.queryByText(says)).toBeNull();
  rerender(draw(false, 3, says));
  expect(screen.getByText(says)).toBeTruthy();
  rerender(draw(false, 0));
  expect(screen.getByText("This draft has no changes. Discard it?")).toBeTruthy();
  rerender(draw(true, 3));
  expect(button("Discard").disabled && button("Keep").disabled).toBe(true);
});

it("publishes a new app that is still empty, and no draft of a published app without changes", () => {
  const view = draftView({ id: "reach", title: "Reach", layout: [] });
  const change = { id: "1", by: "omar@acme.com", at: view.createdAt, summary: "Rename" };
  expect(publishable({ ...view, published: false, changes: [] })).toBe(true);
  expect(publishable({ ...view, published: true, changes: [] })).toBe(false);
  expect(publishable({ ...view, published: true, changes: [change] })).toBe(true);
});
