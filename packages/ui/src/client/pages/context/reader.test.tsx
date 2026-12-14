import { afterEach, expect, it, vi } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { NoteDetail } from "@dipper/core/browser";
import { ACME_METRICS } from "../../../../stories/sample-metrics.ts";
import { MetricsProvider, metricsByName } from "../../components/metric-card.tsx";
import { PageChatProvider } from "../../page-chat.ts";
import { blankNote } from "../../context/editor.tsx";
import { Reader } from "./reader.tsx";
import { noteApi } from "../../context/notes-api.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const title = "Friday refunds";
const at = "2026-11-13T13:00:00.000Z";
const id = "note:23e25e5e-8007-42e6-9016-aa086aacb81f";
const note: NoteDetail = {
  ...blankNote(),
  id,
  title,
  at,
  body: "Use the date of payment.",
  version: 2,
  revision: 1,
  approvedBy: "sam",
  createdAt: at,
  createdBy: "sam",
  homeTitle: "Personal",
  audience: "Only you",
  canEdit: true,
  status: "Stale",
  history: [],
  checks: [
    {
      kind: "Verified",
      by: "sam",
      at,
      evidence: "Compared the batches.",
      expiresAt: "2026-11-20T13:00:00.000Z",
    },
  ],
};
function open(body = note.body) {
  const chat = { ask: vi.fn(), open: vi.fn(), conversations: [] };
  vi.spyOn(noteApi, "references").mockResolvedValue({
    object: { id, title, kind: "Note", canEdit: true, audience: "Only you" },
    owned: [],
    children: [],
    links: [],
    mentionedIn: [],
    usedBy: [],
    dependsOn: [],
  });
  render(
    <PageChatProvider value={chat}>
      <MetricsProvider value={metricsByName(ACME_METRICS.metrics)}>
        <Reader
          note={{ ...note, body }}
          timezone="America/New_York"
          edit={vi.fn()}
          removed={vi.fn()}
        />
      </MetricsProvider>
    </PageChatProvider>,
  );
  return chat;
}
it("keeps permitted metric cards after saving and shows unknown metrics as plain words", async () => {
  open(
    "**Sales:** Use [net revenue](metric:sales.net_revenue), not [margin](metric:sales.secret).",
  );
  expect(await screen.findByRole("button", { name: "net revenue" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "margin" })).toBeNull();
  expect(screen.getByRole("article").textContent).toContain("Use net revenue, not margin.");
});
it("asks about a note with its readable mention and exact ID", () => {
  const chat = open();
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper" }));
  expect(chat.ask).toHaveBeenCalledWith({
    text: `Explain [Friday refunds](${id}) and its evidence.`,
  });
});
it("identifies the old deadline on stale evidence without promising future verification", () => {
  open();
  expect(screen.getAllByText(/Compared the batches/u)[0]?.textContent).toContain(
    "Review deadline Nov 20, 2026",
  );
  expect(screen.queryAllByText(/Expires Nov 20/u)).toHaveLength(0);
});
it("expands revision history from the History toggle button", () => {
  open();
  const toggle = screen.getByRole("button", { name: "History" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(/Approved by sam/u)).toBeTruthy();
});
it("opens the verification form from the Verify button", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  expect(screen.getByRole("button", { name: "Confirm verification" })).toBeTruthy();
});
it("returns focus to Note actions when Remove note is dismissed", async () => {
  open();
  const trigger = screen.getByRole("button", { name: "Note actions" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  const removeItem = await screen.findByRole("menuitem", { name: "Remove note" });
  fireEvent.click(removeItem);
  const cancel = await screen.findByRole("button", { name: "Cancel" });
  fireEvent.click(cancel);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.activeElement).toBe(trigger);
});
