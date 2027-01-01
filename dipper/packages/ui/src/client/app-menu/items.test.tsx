// The menu of an app that was never published, which app.remove and app.set can't find.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { appSummary, fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError } from "../api.ts";
import { DropdownMenu, DropdownMenuContent } from "../../vendor/shadcn/dropdown-menu.tsx";
import { AppMenuProvider } from "./context.tsx";
import { AppMenuItems } from "./items.tsx";

const ignore = (): void => undefined;

function openMenu(
  published: boolean,
  discardDraft: (app: string, version: number) => Promise<void>,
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
    <AppMenuProvider api={fakeApi({ discardDraft })}>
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

async function confirmDelete(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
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
