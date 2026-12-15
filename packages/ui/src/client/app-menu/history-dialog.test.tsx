// History: the app's published versions, and Restore, which puts one into the draft.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi, setSystemTime } from "bun:test";
import type { Api } from "../api.ts";
import { appSummary, draftView, failing, fakeApi } from "../../../test/client/fake-api.ts";
import { HistoryDialog } from "./history-dialog.tsx";

afterEach(() => setSystemTime());

const SALES = appSummary("sales", "Weekly sales");
const VERSIONS = [
  { commit: "c3", at: "2026-01-01T06:30:00Z", by: "maya@acme.com", message: "Add returns" },
  { commit: "c2", at: "2026-01-01", by: "omar@acme.com", message: "Resize trend" },
];
const RESTORED = draftView({ id: "sales", title: "Weekly sales", layout: [] });

/** The app's draft at a version, with that many changes. */
const changed = (version: number, count: number) =>
  draftView(
    { id: "sales", title: "Weekly sales", layout: [] },
    {
      version,
      changes: Array.from({ length: count }, (_, index) => ({
        id: `change-${String(index)}`,
        by: "omar@acme.com",
        at: "2026-01-01T06:30:00.000Z",
        summary: "Change",
      })),
    },
  );

function show(commands: Partial<Api>) {
  const api = fakeApi({ appHistory: async () => Promise.resolve(VERSIONS), ...commands });
  const callbacks = {
    onChanged: vi.fn(),
    onPinned: vi.fn(),
    onArchived: vi.fn(),
    onDraft: vi.fn(),
  };
  const onClose = vi.fn();
  const notify = vi.fn();
  render(
    <HistoryDialog
      app={SALES}
      api={api}
      callbacks={callbacks}
      notify={notify}
      onClose={onClose}
      returnFocusTo={{ current: null }}
    />,
  );
  return { callbacks, notify, onClose };
}

test("lists each version with who published it and when, and restores one into the draft", async () => {
  const restoreVersion = vi.fn(async () => Promise.resolve(RESTORED));
  setSystemTime(new Date("2026-01-02T12:00:00Z"));
  const { callbacks, notify, onClose } = show({
    restoreVersion,
    calendar: async () => Promise.resolve({ timezone: "America/Los_Angeles", weekStart: "monday" }),
  });
  const rows = await screen.findAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Add returnsmaya@acme.com · Dec 31, 2025Published now",
    "Resize trendomar@acme.com · Jan 1Restore",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Restore: Resize trend" }));
  await waitFor(() => {
    expect(callbacks.onDraft).toHaveBeenCalledWith(RESTORED);
  });
  expect(restoreVersion).toHaveBeenCalledWith("sales", "c2", undefined);
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("Restored into the draft."));
  expect(onClose).toHaveBeenCalled();
});

test("asks before a restore discards the draft's changes", async () => {
  const restoreVersion = vi
    .fn<Api["restoreVersion"]>()
    .mockImplementationOnce(failing("The draft of Weekly sales has changes.", "conflict"))
    .mockResolvedValue(RESTORED);
  const { callbacks } = show({
    restoreVersion,
    getDraft: async () => Promise.resolve(changed(4, 3)),
  });
  fireEvent.click(await screen.findByRole("button", { name: "Restore: Resize trend" }));
  const question = await screen.findByRole("alert");
  expect(question.textContent).toContain(
    "The draft already has 3 changes. Restoring this version discards them.",
  );
  expect(callbacks.onDraft).not.toHaveBeenCalled();
  fireEvent.click(within(question).getByRole("button", { name: "Discard them and restore" }));
  await waitFor(() => {
    expect(restoreVersion).toHaveBeenLastCalledWith("sales", "c2", 4);
  });
  expect(callbacks.onDraft).toHaveBeenCalledWith(RESTORED);
});

test("asks again when the draft changed after the person was asked", async () => {
  const conflict = failing("The draft of Weekly sales changed.", "conflict");
  const restoreVersion = vi
    .fn<Api["restoreVersion"]>()
    .mockImplementationOnce(conflict)
    .mockImplementationOnce(conflict)
    .mockResolvedValue(RESTORED);
  const getDraft = vi
    .fn<Api["getDraft"]>()
    .mockResolvedValueOnce(changed(4, 3))
    .mockResolvedValue(changed(5, 4));
  const { callbacks } = show({ restoreVersion, getDraft });
  fireEvent.click(await screen.findByRole("button", { name: "Restore: Resize trend" }));
  const discard = { name: "Discard them and restore" };
  fireEvent.click(await screen.findByRole("button", discard));
  await screen.findByText("The draft changed since you looked.");
  expect(screen.getByText(/The draft already has 4 changes\./)).toBeDefined();
  expect(callbacks.onDraft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", discard));
  await waitFor(() => {
    expect(restoreVersion).toHaveBeenLastCalledWith("sales", "c2", 5);
  });
  expect(callbacks.onDraft).toHaveBeenCalledWith(RESTORED);
});
