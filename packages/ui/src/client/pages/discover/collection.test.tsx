// @vitest-environment happy-dom
import type { Checklist } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CollectionPage } from "./collection.tsx";
import { noteApi } from "../context/notes-api.ts";
import { collectionApi } from "./collection-api.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("shows the human check only after setup and submits this result's evidence at the displayed version", async () => {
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
  render(<CollectionPage id={current.id}>{null}</CollectionPage>);
  expect(await screen.findByText(/0 of 1 verified/)).toBeDefined();
  expect((await screen.findByRole("link", { name: "Add decision" })).getAttribute("href")).toBe(
    "/context?object=started%3A1&note=new&type=Decision",
  );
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
