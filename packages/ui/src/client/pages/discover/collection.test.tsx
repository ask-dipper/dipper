import type { Checklist } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi, beforeEach } from "bun:test";
import { PageChatProvider } from "../../page-chat.ts";
import { Result } from "./result.tsx";
import { CollectionPage } from "./collection.tsx";
import { noteApi } from "../../context/notes-api.ts";
import { collectionApi } from "./collection-api.ts";
import { CALENDAR } from "../../../../test/client/fake-api.ts";
import { api } from "../../api.ts";

// Times are written in the client's time zone, which the page reads with calendar.get.
beforeEach(() => {
  vi.spyOn(api, "calendar").mockResolvedValue(CALENDAR);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const current: Checklist = {
  id: "started:1",
  template: "collection:1",
  title: "Check sales",
  description: "Weekly",
  version: 4,
  total: 1,
  verified: 0,
  complete: false,
  started: true,
  markdown: "",
  copies: [],
  steps: [
    {
      item: "example:brief",
      available: true,
      category: "Routines",
      title: "Briefing",
      result: "Matches last week.",
      optional: false,
      status: "Set up",
      permission: "Only you",
      requirements: ["Orders"],
    },
  ],
};
it("shows the human check only after setup and submits this result's evidence at the displayed version", async () => {
  vi.spyOn(noteApi, "references").mockResolvedValue({
    object: {
      id: current.id,
      title: current.title,
      kind: "Collection",
      audience: "Only you",
      canEdit: true,
    },
    owned: [],
    links: [],
    children: [],
    mentionedIn: [],
    usedBy: [],
    dependsOn: [],
  });
  vi.spyOn(collectionApi, "get").mockResolvedValue(current);
  const verify = vi
    .spyOn(collectionApi, "verify")
    .mockResolvedValue({ ...current, complete: true });
  const ask = vi.fn();
  render(
    <PageChatProvider value={{ ask, open: vi.fn(), conversations: [] }}>
      <CollectionPage id={current.id}>{null}</CollectionPage>
    </PageChatProvider>,
  );
  expect(await screen.findByText(/0 of 1 verified/)).toBeDefined();
  expect((await screen.findByRole("link", { name: "Add decision" })).getAttribute("href")).toBe(
    "/context?object=started%3A1&note=new&type=Decision",
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue in chat" }));
  expect(ask).toHaveBeenCalledWith({
    text: "Resume [Check sales](context:started:1). What can we work on next given my choices and outstanding requests?",
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify result" }));
  expect(verify).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("What did you check?"), {
    target: { value: "Compared source totals" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm result" }));
  expect(verify).toHaveBeenCalledWith({
    id: current.id,
    version: 4,
    step: "example:brief",
    evidence: "Compared source totals",
  });
});
it("links a pending request once instead of repeating its status or offering to send it again", () => {
  const [step] = current.steps;
  if (!step) {
    throw new Error("No step");
  }
  render(
    <Result
      list={current}
      step={{
        ...step,
        dependency: "Inventory",
        status: "Waiting on developer",
        request: { id: "request:1", status: "Waiting on developer" },
      }}
    />,
  );
  expect(screen.getAllByText(/Waiting on developer/u)).toHaveLength(1);
  expect(screen.queryByText("Request details")).toBeNull();
  expect(screen.getByRole("link", { name: "Inventory · Waiting on developer" })).toBeDefined();
});
