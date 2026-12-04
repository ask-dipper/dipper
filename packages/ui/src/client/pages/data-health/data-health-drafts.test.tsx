// @vitest-environment happy-dom
// A pipe's draft as a row of its own in Loads on the Data health page
// (concept/interface.md#drafts-in-the-app).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ApiError, type Api } from "../../api.ts";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { HEALTH_NOW, sampleLoads } from "../../../../stories/sample-health.ts";
import {
  KLAVIYO_CHECK,
  KLAVIYO_DRAFT,
  KLAVIYO_KEPT,
  KLAVIYO_LOADED,
} from "../../../../stories/sample-pipe-drafts.ts";
import { DataHealthPage } from "./data-health.tsx";

function acme(commands: Partial<Api> = {}): Api {
  return fakeApi({
    ...sampleLoads(),
    calendar: async () => Promise.resolve(CALENDAR),
    listKeptDrafts: async () => Promise.resolve([KLAVIYO_DRAFT]),
    getPipeDraft: async () => Promise.resolve(KLAVIYO_KEPT),
    getPipeCheck: async () => Promise.resolve(KLAVIYO_CHECK),
    keptDraftSummary: async () => Promise.resolve(null),
    ...commands,
  });
}

const draw = (commands: Partial<Api> = {}, runsLoads = true) =>
  render(<DataHealthPage api={acme(commands)} runsLoads={runsLoads} now={HEALTH_NOW} />);
const row = async () => within(await screen.findByRole("row", { name: "Draft pipe klaviyo" }));
const publish = async () => (await row()).getByRole("button", { name: "Publish" });

test("shows a developer the pipe's draft above the loads, with its check, tables, and hosts", async () => {
  draw();
  const draft = await row();
  expect(draft.getByText("Draft pipe")).toBeDefined();
  expect(draft.getByText("Profiles and campaigns from Klaviyo.")).toBeDefined();
  expect(draft.getByText(/Changed by maya@acme.com/).textContent).toBe(
    "Changed by maya@acme.com, 15 minutes ago",
  );
  expect(await draft.findByText("The check loaded 2 tables, 9 minutes ago.")).toBeDefined();
  expect(draft.getByRole("rowheader", { name: "profiles" })).toBeDefined();
  expect(draft.getByText("1,204")).toBeDefined();
  expect(
    await draft.findByText(
      "Connects to a.klaviyo.com. Publishing adds its load, set to run daily with its schedule off.",
    ),
  ).toBeDefined();
  expect((await publish()).hasAttribute("disabled")).toBe(false);
});

test("reads no drafts for someone who doesn't run loads", async () => {
  const listKeptDrafts = vi.fn(async () => Promise.resolve([KLAVIYO_DRAFT]));
  draw({ listKeptDrafts }, false);
  await screen.findAllByText("Keep up to date");
  expect(listKeptDrafts).not.toHaveBeenCalled();
  expect(screen.queryByRole("row", { name: "Draft pipe klaviyo" })).toBeNull();
});

test("keeps Publish off until a check of this version loaded, and says why", async () => {
  const failed = {
    ...KLAVIYO_CHECK,
    check: {
      ...KLAVIYO_LOADED,
      run: { id: "check-8", status: "failed" as const },
      reason: "a.klaviyo.com answered 401",
      tables: [],
    },
  };
  draw({ getPipeCheck: async () => Promise.resolve(failed) });
  expect(
    await (
      await row()
    ).findByText(
      "The check failed: a.klaviyo.com answered 401. Ask Dipper to fix it and check it again.",
    ),
  ).toBeDefined();
  expect((await publish()).hasAttribute("disabled")).toBe(true);
});

test("says when the latest check read an earlier version", async () => {
  draw({
    getPipeCheck: async () =>
      Promise.resolve({
        ...KLAVIYO_CHECK,
        version: 4,
        check: { ...KLAVIYO_LOADED, current: false },
      }),
  });
  expect(await (await row()).findByText(/read an earlier version of the draft/)).toBeDefined();
  expect((await publish()).hasAttribute("disabled")).toBe(true);
});

test("publishes at the checked version with each table's columns marked personal data", async () => {
  const publishKeptDraft = vi.fn(async () => Promise.resolve());
  draw({ publishKeptDraft });
  const draft = await row();
  fireEvent.click(await draft.findByRole("button", { name: "email" }));
  fireEvent.click(draft.getByRole("button", { name: "phone_number" }));
  expect(draft.getByRole("button", { name: "email" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(await publish());
  const dialog = within(await screen.findByRole("dialog", { name: "Publish klaviyo?" }));
  expect(
    await dialog.findByText(
      "The pipe sends its key to a.klaviyo.com. Its check loaded 1,300 rows into 2 tables. It records profiles.email and profiles.phone_number as personal data, and no other column. Dipper then adds its load, set to run daily with its schedule off.",
    ),
  ).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
  await waitFor(() => {
    expect(publishKeptDraft).toHaveBeenCalledWith({
      kind: "source.pipe",
      name: "klaviyo",
      version: 3,
      pii: { profiles: ["email", "phone_number"], campaigns: [] },
    });
  });
  expect(
    await screen.findByText("Published klaviyo. Its load is added with its schedule off."),
  ).toBeDefined();
});

test("shows a refused publish and keeps the draft", async () => {
  const publishKeptDraft = vi.fn(async () =>
    Promise.reject(new ApiError("Set the key for a.klaviyo.com first.", { code: "invalid_input" })),
  );
  draw({ publishKeptDraft });
  await (await row()).findByText(/The check loaded/);
  fireEvent.click(await publish());
  const dialog = within(await screen.findByRole("dialog", { name: "Publish klaviyo?" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Publish" }));
  expect(await dialog.findByText("Set the key for a.klaviyo.com first.")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(await row()).toBeDefined();
});

test("discards at the version shown, after asking", async () => {
  const discardKeptDraft = vi.fn(async () => Promise.resolve());
  draw({ discardKeptDraft });
  const draft = await row();
  await draft.findByText(/The check loaded/);
  fireEvent.click(draft.getByRole("button", { name: "Discard" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Discard the draft of klaviyo?" }),
  );
  fireEvent.click(dialog.getByRole("button", { name: "Discard" }));
  await waitFor(() => {
    expect(discardKeptDraft).toHaveBeenCalledWith({
      kind: "source.pipe",
      name: "klaviyo",
      version: 3,
    });
  });
});

/** How many columns each of a table's rows fills, counting cells that span rows from above. */
function widths(table: HTMLTableElement): number[] {
  let spanning: number[] = [];
  return Array.from(table.querySelectorAll(":scope > thead > tr, :scope > tbody > tr"), (tr) => {
    const cells = Array.from(tr.children).filter((cell) => cell instanceof HTMLTableCellElement);
    const width = spanning.length + cells.reduce((sum, cell) => sum + cell.colSpan, 0);
    spanning = [
      ...spanning.map((left) => left - 1),
      ...cells.filter((cell) => cell.rowSpan > 1).map((cell) => cell.rowSpan - 1),
    ].filter((left) => left > 0);
    return width;
  });
}

test.each([
  ["a developer, with Run now and a draft", true],
  ["someone who only reads loads", false],
])("fills every column of every Loads row for %s", async (_, runsLoads) => {
  draw({}, runsLoads);
  if (runsLoads) {
    await row();
  }
  const loads = within(screen.getByRole("region", { name: "Loads" }));
  const [table] = await loads.findAllByRole("table");
  if (!(table instanceof HTMLTableElement)) {
    throw new Error("No Loads table");
  }
  const columns = runsLoads ? 7 : 6;
  expect(loads.getAllByRole("columnheader").slice(0, columns)).toHaveLength(columns);
  expect(new Set(widths(table))).toEqual(new Set([columns]));
});
