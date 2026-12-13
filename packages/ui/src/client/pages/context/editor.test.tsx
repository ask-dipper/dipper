// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { blankNote, NoteEditor } from "./editor.tsx";

afterEach(cleanup);
test("submits the version opened even if the note refreshes under the editor", () => {
  const save = vi.fn(async () => Promise.resolve());
  const note = {
    ...blankNote(),
    title: "Returns",
    body: "Count by day",
    id: "note:123",
    version: 1,
    revision: 1,
    at: "now",
    approvedBy: "sam",
    checks: [],
    createdBy: "sam",
    createdAt: "now",
    status: "Unverified",
    audience: "Only you",
    canEdit: true,
    homeTitle: "Personal",
  } as const;
  const view = render(
    <NoteEditor note={{ ...note, checks: [] }} canShare onSave={save} cancel={vi.fn()} />,
  );
  fireEvent.change(screen.getByLabelText("Markdown"), { target: { value: "By return date" } });
  view.rerender(
    <NoteEditor
      note={{ ...note, version: 2, checks: [] }}
      canShare
      onSave={save}
      cancel={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ version: 1, body: "By return date" }),
  );
});
test("shows the intended audience and keeps preferences private before explicit save", () => {
  const save = vi.fn(async () => Promise.resolve());
  render(<NoteEditor canShare onSave={save} cancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Short reports" } });
  fireEvent.change(screen.getByLabelText("Markdown"), { target: { value: "Use bullets." } });
  fireEvent.change(screen.getByLabelText("Note type"), { target: { value: "Preference" } });
  expect(screen.queryByRole("option", { name: /Workspace/ })).toBeNull();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      home: "personal",
      type: "Preference",
      title: "Short reports",
      body: "Use bullets.",
    }),
  );
});
