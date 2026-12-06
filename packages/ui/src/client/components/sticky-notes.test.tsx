// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { SendOp } from "../data/app-edit.ts";
import { StickyNotes } from "./sticky-notes.tsx";

const NOTES = [{ id: "goal", text: "For the Monday meeting.", by: "sam@acme.com" }];

async function dialogFrom(name: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("dialog");
}

it("adds a callout pinned to the selected placeholder", async () => {
  const edit = vi.fn<SendOp>().mockResolvedValue(undefined);
  render(<StickyNotes notes={[]} pinned on="rev" pinTitle="Revenue" edit={edit} />);
  const dialog = await dialogFrom("Add callout to Revenue");
  fireEvent.change(within(dialog).getByLabelText("Callout text"), {
    target: { value: " Compare to last year. " },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(edit.mock.calls[0]?.[0]).toMatchObject({
    op: "callout.add",
    callout: { on: "rev", text: "Compare to last year." },
  });
});

it("changes and removes an existing note through the same draft", async () => {
  const edit = vi.fn<SendOp>().mockResolvedValue(undefined);
  render(<StickyNotes notes={NOTES} edit={edit} />);
  const change = await dialogFrom("Edit callout");
  fireEvent.change(within(change).getByLabelText("Callout text"), {
    target: { value: "For the Friday meeting." },
  });
  fireEvent.click(within(change).getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  const remove = await dialogFrom("Remove callout");
  fireEvent.click(within(remove).getByRole("button", { name: "Remove" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(edit.mock.calls).toEqual([
    [{ op: "callout.update", callout: "goal", set: { text: "For the Friday meeting." } }],
    [{ op: "callout.remove", callout: "goal" }],
  ]);
});

it("shows a viewer the note and its author without edit controls", () => {
  render(<StickyNotes notes={NOTES} />);
  expect(screen.getByText("For the Monday meeting.")).toBeTruthy();
  expect(screen.getByText("sam@acme.com")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
