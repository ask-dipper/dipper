// The Apps page's folders: they gather apps, open and close on a click, and give way to a search.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { appSummary, fakeApi } from "../../../test/client/fake-api.ts";
import { MenuDialog } from "../app-menu/dialogs.tsx";
import { AppsPage } from "../pages/apps/apps.tsx";

const APPS = [
  appSummary("ads", "Ads"),
  appSummary("oct", "October", { folder: "Reviews", updatedAt: "2026-10-01T14:00:00.000Z" }),
  appSummary("nov", "November", { folder: "reviews", updatedAt: "2026-11-01T14:00:00.000Z" }),
  appSummary("stock", "Stock", { folder: "Operations", updatedAt: "2026-10-15T14:00:00.000Z" }),
];

const api = fakeApi({
  listApps: async () => Promise.resolve(APPS),
  listHubs: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve([]),
  recentApps: async () => Promise.resolve([]),
  calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "America/New_York" }),
});

const show = (query = "") => {
  window.history.replaceState(null, "", `/apps${query}`);
  return render(<AppsPage api={api} person={{ email: "sam@acme.com", editor: false }} />);
};

/** The names of the rows on the page, in order, those in an open folder too. */
const titles = (): (string | null)[] =>
  [...document.querySelectorAll("li [data-title]")].map((title) => title.textContent);

beforeEach(() => {
  window.localStorage.clear();
});

it("lists folders first, and opens and closes one on a click", async () => {
  const { unmount } = show();
  const folder = await screen.findByRole("button", { name: /^Reviews\s*2 apps$/ });
  expect(titles()).toEqual(["Operations", "Reviews", "Ads"]);
  expect(folder.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(folder);
  expect(folder.getAttribute("aria-expanded")).toBe("true");
  const inside = within(screen.getByRole("list", { name: "Reviews" }));
  expect(inside.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/apps/nov",
    "/apps/oct",
  ]);

  // Leaving the page and coming back finds the folder as it was left.
  unmount();
  const again = show();
  fireEvent.click(
    await screen.findByRole("button", { name: /^Reviews\s*2 apps$/, expanded: true }),
  );
  expect(titles()).toEqual(["Operations", "Reviews", "Ads"]);
  again.unmount();
});

it("orders folders by the apps in them when the list is by time, and by name otherwise", async () => {
  const byTime = show("?sort=updated-desc");
  await screen.findByRole("button", { name: /^Reviews\s*2 apps$/ });
  expect(titles()).toEqual(["Reviews", "Operations", "Ads"]);
  byTime.unmount();
  show("?sort=title-desc");
  await screen.findByRole("button", { name: /^Reviews\s*2 apps$/ });
  expect(titles()).toEqual(["Reviews", "Operations", "Ads"]);
});

it("finds an app in a closed folder, and all of a folder's apps by its name", async () => {
  const one = show("?q=november");
  await screen.findByRole("link", { name: /November/ });
  expect(titles()).toEqual(["November"]);
  one.unmount();
  show("?q=reviews");
  await screen.findByRole("link", { name: /November/ });
  expect(titles()).toEqual(["November", "October"]);
  expect(screen.queryByRole("button", { name: /Reviews/ })).toBeNull();
});

it("takes an app out of its folder, and won't move it to where it is", async () => {
  const setAppFolder = vi.fn(async () => Promise.resolve(appSummary("oct", "October")));
  const ignore = (): void => undefined;
  const onChanged = vi.fn();
  render(
    <MenuDialog
      dialog={{
        kind: "folder",
        app: appSummary("oct", "October", { folder: "Reviews" }),
        callbacks: { onChanged, onPinned: ignore, onArchived: ignore },
      }}
      api={fakeApi({ listApps: async () => Promise.resolve(APPS), setAppFolder })}
      notify={ignore}
      onClose={ignore}
      returnFocusTo={{ current: null }}
    />,
  );
  // The person's folders come from app.list, which answers after the dialog opens.
  await act(async () => Promise.resolve());
  const move = screen.getByRole("button", { name: "Move" });
  expect(move.hasAttribute("disabled")).toBe(true);
  const pick = screen.getByRole("combobox", { name: "Folder" });
  fireEvent.keyDown(pick, { key: "ArrowDown" });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "No folder",
    "Operations",
    "Reviews",
    "New folder…",
  ]);
  fireEvent.keyDown(screen.getByRole("option", { name: "No folder" }), { key: "Enter" });
  fireEvent.click(move);
  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  expect(setAppFolder).toHaveBeenCalledWith("oct", null);
});

it("lets an editor rename a folder from its menu, and leaves it open", async () => {
  const renameFolder = vi.fn(async () => Promise.resolve());
  window.localStorage.setItem("dipper.open-folders", "operations");
  window.history.replaceState(null, "", "/apps");
  const commands = { ...api, renameFolder, listArchivedApps: async () => Promise.resolve([]) };
  render(<AppsPage api={commands} person={{ email: "li@acme.com", editor: true }} />);
  fireEvent.keyDown(await screen.findByRole("button", { name: "More for Operations" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Rename folder…" }));
  const name = screen.getByRole("textbox", { name: "Folder name" });
  expect(screen.getByRole("button", { name: "Rename" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(name, { target: { value: " Warehouse " } });
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(renameFolder).toHaveBeenCalledWith("Operations", "Warehouse");
  expect(window.localStorage.getItem("dipper.open-folders")).toBe("warehouse");
});

it("gives a viewer no folder menu", async () => {
  show();
  await screen.findByRole("button", { name: /^Reviews/ });
  expect(screen.queryByRole("button", { name: "More for Reviews" })).toBeNull();
});
