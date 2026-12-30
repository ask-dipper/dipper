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
  const draw = (busy: boolean, count: number) => (
    <Review
      view={{
        ...view,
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
  rerender(draw(true, 3));
  expect(button("Discard").disabled && button("Keep").disabled).toBe(true);
});

it("says when a draft isn't fully checked, and still lets it be published", () => {
  const unchecked = "Dipper couldn't finish checking this draft against your data.";
  render(
    <Review
      view={{ ...draftView({ id: "reach", title: "Reach", layout: [] }), unchecked }}
      title="Reach"
      timezone="America/New_York"
      actions={DRAFT_ACTIONS}
      onClose={() => undefined}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe(unchecked);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Publish" }).disabled).toBe(false);
});
