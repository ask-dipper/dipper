import { afterEach, expect, it, vi } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { WorkingNote } from "@dipper/core/browser";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import { ApiError } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { WorkingReader, workingApi, matchesLead } from "./working.tsx";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const key = { id: "working:fde6d694-441a-4141-80fc-991fe0041447", version: 1 };
const note: WorkingNote = {
  ...key,
  topic: "Refunds",
  conversation: "c1",
  date: "2026-11-13",
  next: "Compare processing dates",
  createdAt: "2026-11-19T14:00:00.000Z",
  expiresAt: "2026-11-26T14:00:00.000Z",
  evidence: [
    {
      id: "app:weekly-sales",
      title: "Weekly sales",
      audience: "Workspace",
      kind: "App",
      canEdit: false,
    },
  ],
};
function opened() {
  const chat = { ask: vi.fn(), open: vi.fn(), conversations: [] };
  const done = vi.fn();
  render(
    <PageChatProvider value={chat}>
      <WorkingReader note={note} timezone="America/New_York" done={done} />
    </PageChatProvider>,
  );
  return { chat, done };
}
it("shows provenance, allows private search and starts a new chat with an opaque selection", async () => {
  const resume = vi.spyOn(workingApi, "resume").mockResolvedValue(note);
  const { chat } = opened();
  expect(matchesLead(note, { visibility: "Personal", text: "refund" })).toBe(true);
  expect(matchesLead(note, { visibility: "Shared" })).toBe(false);
  expect(matchesLead(note, { status: "Verified" })).toBe(false);
  expect(screen.getByText(/Expires Nov 26, 2026/u)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Open original chat" }));
  expect(chat.open).toHaveBeenCalledWith(note.conversation);
  fireEvent.click(screen.getByRole("button", { name: "Resume in new chat" }));
  await waitFor(() => {
    expect(chat.ask).toHaveBeenCalledWith({
      text: "Resume my unfinished investigation.",
      working: key,
    });
  });
  expect(resume).toHaveBeenCalledWith(key);
});
it("edits only the check, blocks an unavailable resume and asks before deletion", async () => {
  const edit = vi.spyOn(workingApi, "edit").mockResolvedValue(undefined);
  const remove = vi.spyOn(workingApi, "remove").mockResolvedValue(undefined);
  vi.spyOn(workingApi, "resume").mockRejectedValue(
    new ApiError("Check access again", { code: "not_found" }),
  );
  const { chat, done } = opened();
  fireEvent.click(screen.getByRole("button", { name: "Resume in new chat" }));
  expect(await screen.findByText("Check access again")).toBeDefined();
  expect(chat.ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  pickChoice(screen.getByRole("combobox", { name: "Next check" }), "Reconcile totals");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => {
    expect(edit).toHaveBeenCalledWith({ ...key, next: "Reconcile totals", date: note.date });
  });
  fireEvent.click(await screen.findByRole("button", { name: "Remove working note" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
  await waitFor(() => {
    expect(done).toHaveBeenCalled();
  });
  expect(remove).toHaveBeenCalledWith(key);
});
