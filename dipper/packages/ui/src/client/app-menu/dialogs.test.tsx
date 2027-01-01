// Deleting an app from its menu, when its stored rows couldn't be cleared.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { appSummary, CALENDAR, draftView, fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../api.ts";
import { MenuDialog } from "./dialogs.tsx";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

it("says when a deleted app's rows are left behind", async () => {
  const answer = { ok: true, result: { app: "crm", rowsLeft: "Its rows are still there." } };
  globalThis.fetch = async () => Promise.resolve(Response.json(answer));
  const ignore = (): void => undefined;
  const callbacks = {
    onSet: async () => Promise.resolve(),
    onChanged: ignore,
    onPinned: ignore,
    onArchived: ignore,
  };
  const onClose = vi.fn();
  render(
    <MenuDialog
      dialog={{ kind: "remove", app: appSummary("crm", "CRM"), callbacks }}
      api={fakeApi({})}
      notify={ignore}
      onClose={onClose}
      returnFocusTo={{ current: null }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete app" }));
  expect(await screen.findByText("Its rows are still there.")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  // The app is gone, so there is nothing left to delete, and closing leaves its page.
  expect(screen.queryByRole("button", { name: "Delete app" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Go to Apps" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(globalThis.location.pathname).toBe("/apps");
});

it("asks before a restore drops an app draft's changes, naming the draft it asked about", async () => {
  const restoreVersion = vi.fn<Api["restoreVersion"]>(async () =>
    Promise.reject(new ApiError("The draft already has 2 changes.", { code: "conflict" })),
  );
  const ignore = (): void => undefined;
  const version = { at: "2026-11-03T15:00:00.000Z", by: "li@acme.com" };
  render(
    <MenuDialog
      dialog={{
        kind: "history",
        app: appSummary("crm", "CRM"),
        callbacks: {
          onSet: async () => Promise.resolve(),
          onChanged: ignore,
          onPinned: ignore,
          onArchived: ignore,
        },
      }}
      api={fakeApi({
        calendar: async () => Promise.resolve(CALENDAR),
        appHistory: async () =>
          Promise.resolve([
            { ...version, commit: "c2", message: "Resize Revenue" },
            { ...version, commit: "c1", message: "Add CRM" },
          ]),
        restoreVersion,
        getDraft: async () =>
          Promise.resolve(draftView({ id: "crm", title: "CRM", layout: [] }, { version: 4 })),
      })}
      notify={ignore}
      onClose={ignore}
      returnFocusTo={{ current: null }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Restore: Add CRM" }));
  await screen.findByText(/Restoring this version discards them\./);
  fireEvent.click(screen.getByRole("button", { name: "Discard them and restore" }));
  await screen.findByText("The draft changed since you looked.");
  expect(restoreVersion).toHaveBeenLastCalledWith("crm", "c1", 4);
});

it("keeps an app's instructions in its draft, at the version it read", async () => {
  const view = draftView({ id: "crm", title: "CRM", layout: [], instructions: "Six cards." });
  const draftInstructions = vi.fn<Api["draftInstructions"]>(async () => Promise.resolve(view));
  const ignore = (): void => undefined;
  const onDraft = vi.fn();
  render(
    <MenuDialog
      dialog={{
        kind: "instructions",
        app: appSummary("crm", "CRM"),
        callbacks: {
          onSet: async () => Promise.resolve(),
          onChanged: ignore,
          onPinned: ignore,
          onArchived: ignore,
          onDraft,
        },
      }}
      api={fakeApi({
        getDraft: async () => Promise.resolve({ ...view, version: 4 }),
        draftInstructions,
      })}
      notify={ignore}
      onClose={ignore}
      returnFocusTo={{ current: null }}
    />,
  );
  const box = await screen.findByDisplayValue("Six cards.");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  expect(save.disabled).toBe(true);
  fireEvent.change(box, { target: { value: "x".repeat(4001) } });
  expect(screen.getByText(/^Shorten this by 1 /u)).toBeTruthy();
  expect(save.disabled).toBe(true);
  fireEvent.change(box, { target: { value: " " } });
  fireEvent.click(save);
  await waitFor(() => {
    expect(onDraft).toHaveBeenCalledTimes(1);
  });
  expect(draftInstructions).toHaveBeenCalledWith("crm", null, { custom: false, version: 4 });
});
