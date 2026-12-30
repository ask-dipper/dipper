import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { DRAFT_ACTIONS, draftView } from "../../../test/client/fake-api.ts";
import { Review } from "./review.tsx";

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

it("says when a draft isn't fully checked, beside what a discard keeps, and lets it publish", () => {
  const says = "This draft has 2 records in cards. Discarding keeps them for 30 days.";
  const unchecked = "Dipper couldn't finish checking this draft against your data.";
  render(
    <Review
      view={{
        ...draftView({ id: "reach", title: "Reach", layout: [] }),
        unchecked,
        discard: { tables: [], says },
      }}
      title="Reach"
      timezone="America/New_York"
      actions={DRAFT_ACTIONS}
      onClose={() => undefined}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe(unchecked);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Publish" }).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Discard draft…" }));
  expect(screen.getByText(says)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe(unchecked);
});

it("publishes the cube changes an app needs with it, and says which", () => {
  let published = 0;
  const cube = { kind: "cube.edit", name: "orders", version: 2 };
  const change = { id: "1", by: "omar@acme.com", at: "2026-07-01T12:00:00Z", summary: "add Value" };
  render(
    <Review
      view={{
        ...draftView({ id: "reach", title: "Reach", layout: [] }),
        changes: [change],
        problems: ["orders.value isn't in the Cube model."],
        cubeDrafts: { drafts: [cube], warnings: [], needed: [cube] },
      }}
      title="Reach"
      timezone="America/New_York"
      actions={{ ...DRAFT_ACTIONS, publish: () => (published += 1) }}
      onClose={() => undefined}
    />,
  );
  expect(screen.queryByText("Fix these before publishing")).toBeNull();
  expect(screen.getByRole("note").textContent).toContain("needs changes to orders");
  fireEvent.click(screen.getByRole("button", { name: "Publish together" }));
  expect(published).toBe(1);
});
