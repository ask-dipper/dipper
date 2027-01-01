// The menu of an app that was never published, which app.remove and app.set can't find.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { appSummary, draftView, fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../api.ts";
import { DropdownMenu, DropdownMenuContent } from "../../vendor/shadcn/dropdown-menu.tsx";
import { AppMenuProvider } from "./context.tsx";
import { AppMenuItems } from "./items.tsx";

const ignore = (): void => undefined;

const DRAFT = draftView({ id: "the-map", title: "The Map", layout: [] });

function openMenu(
  published: boolean,
  discardDraft: (app: string, version: number) => Promise<void>,
  getDraft: Api["getDraft"] = async () => Promise.resolve(DRAFT),
) {
  const app = appSummary("the-map", "The Map", {
    can: {
      edit: true,
      setVisibility: true,
      setOwner: true,
      lock: true,
      archive: true,
      restore: false,
    },
    draft: { version: 3, changes: 2, updatedAt: "2026-11-03T15:04:05Z", published },
  });
  render(
    <AppMenuProvider api={fakeApi({ discardDraft, getDraft })}>
      <DropdownMenu open>
        <DropdownMenuContent>
          <AppMenuItems
            app={app}
            pinned={false}
            onSet={async () => Promise.resolve()}
            onChanged={ignore}
            onPinned={ignore}
            onArchived={ignore}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </AppMenuProvider>,
  );
}

/** Confirms, once the dialog has read what the draft holds. */
async function confirmDelete(): Promise<void> {
  const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Delete draft" });
  await waitFor(() => {
    expect(button.disabled).toBe(false);
  });
  fireEvent.click(button);
}

const names = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

it("offers only what works on an app never published, and deletes its draft", async () => {
  const discardDraft = vi.fn(async () => Promise.resolve());
  openMenu(false, discardDraft);
  expect(names()).toEqual(["Copy link", "Instructions…", "Delete draft…"]);
  fireEvent.click(screen.getByText("Delete draft…"));
  await confirmDelete();
  await waitFor(() => {
    expect(discardDraft).toHaveBeenCalledWith("the-map", 3);
  });
  await waitFor(() => {
    expect(screen.queryByText("Delete The Map?")).toBeNull();
  });
});

it("says how many records the draft holds, and how long they stay, before it can be deleted", async () => {
  const says = "This draft has 2 records in cards. Discarding keeps them for 30 days.";
  const draft = { ...DRAFT, discard: { tables: [{ table: "cards", count: 2 }], says } };
  const discardDraft = vi.fn(async () => Promise.resolve());
  let read: (view: typeof draft) => void = ignore;
  openMenu(
    false,
    discardDraft,
    async () =>
      new Promise((resolve) => {
        read = resolve;
      }),
  );
  fireEvent.click(screen.getByText("Delete draft…"));
  const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Delete draft" });
  expect(button.disabled).toBe(true);
  read(draft);
  expect(await screen.findByText(says, { exact: false })).toBeTruthy();
  await confirmDelete();
  await waitFor(() => {
    expect(discardDraft).toHaveBeenCalledWith("the-map", 3);
  });
});

it("still deletes a draft it can't read", async () => {
  const discardDraft = vi.fn(async () => Promise.resolve());
  openMenu(false, discardDraft, async () => Promise.reject(new ApiError("Unreadable.")));
  fireEvent.click(screen.getByText("Delete draft…"));
  expect(await screen.findByText(/keeps any records entered in it for 30 days/)).toBeTruthy();
  await confirmDelete();
  await waitFor(() => {
    expect(discardDraft).toHaveBeenCalled();
  });
});

it("says why when the draft can't be deleted", async () => {
  openMenu(false, async () => Promise.reject(new ApiError("The draft changed.")));
  fireEvent.click(screen.getByText("Delete draft…"));
  await confirmDelete();
  expect(await screen.findByText("The draft changed.")).toBeTruthy();
});

it("keeps every item for a published app with a draft", () => {
  openMenu(true, async () => Promise.resolve());
  expect(names()).toContain("Pin to Home");
  expect(names()).toContain("Delete app…");
  expect(names()).not.toContain("Delete draft…");
});
