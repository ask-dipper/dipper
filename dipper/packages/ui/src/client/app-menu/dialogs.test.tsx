// Deleting an app from its menu, when its stored rows couldn't be cleared.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { appSummary, fakeApi } from "../../../test/client/fake-api.ts";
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
