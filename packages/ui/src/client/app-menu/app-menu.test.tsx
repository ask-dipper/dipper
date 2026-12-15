import type { AppCan, AppSummary } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import type { Api } from "../api.ts";
import { appSummary, failing, fakeApi } from "../../../test/client/fake-api.ts";
import { AppMenuProvider } from "./context.tsx";
import { AppMenuItems, type AppMenuItemsProps } from "./items.tsx";

const VIEWER: Partial<AppCan> = {};
const EDITOR: Partial<AppCan> = { edit: true, setVisibility: true, archive: true };
const OWNER: Partial<AppCan> = { ...EDITOR, lock: true };
const ADMIN: Partial<AppCan> = { ...OWNER, setOwner: true };

const can = (more: Partial<AppCan>): AppCan => ({
  edit: false,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
  ...more,
});

const SALES = appSummary("sales", "Weekly sales", {
  visibility: "restricted",
  groups: ["finance"],
  owner: "li@acme.com",
});

const SIGN_IN = "Sign in to Dipper to change anything.";

const ACCESS = {
  groups: [
    { name: "pii", description: "Customer names and emails" },
    { name: "finance", description: "Margins" },
    { name: "marketing", description: "Ads" },
  ],
  people: ["maya@acme.com", "li@acme.com", "omar@acme.com"],
};

function callbacks() {
  return { onChanged: vi.fn(), onPinned: vi.fn(), onArchived: vi.fn() };
}

type Shown = Partial<AppMenuItemsProps> & { readonly can?: Partial<AppCan> };

/** Opens a menu of the items, as a row's or the top bar's "⋯" would. */
async function open(shown: Shown = {}, commands: Partial<Api> = {}) {
  const { can: rights = VIEWER, app = SALES, ...rest } = shown;
  const props = { pinned: false, ...callbacks(), ...rest, app: { ...app, can: can(rights) } };
  render(
    <AppMenuProvider api={fakeApi(commands)}>
      <DropdownMenu>
        <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
        <DropdownMenuContent>
          <AppMenuItems {...props} />
        </DropdownMenuContent>
      </DropdownMenu>
    </AppMenuProvider>,
  );
  await openMenu();
  return props;
}

async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole("button", { name: "Settings" }), { key: "Enter" });
  await screen.findByRole("menu");
}

const items = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[role="menuitem"]'), (item) => item.textContent);

function choose(name: string | RegExp): void {
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

const changed = (more: Partial<AppSummary>) => ({ ...SALES, ...more, can: can(EDITOR) });

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales?channel=web");
});

describe("the items each person sees", () => {
  it("offers a viewer only Pin to Home and Copy link", async () => {
    await open({ can: VIEWER });
    expect(items()).toEqual(["Pin to Home", "Copy link"]);
  });

  it("offers an editor Rename, Icon and color, Visibility, History, and Archive", async () => {
    await open({ can: EDITOR });
    expect(items()).toEqual([
      "Pin to Home",
      "Copy link",
      "Rename…",
      "Edit description…",
      "Icon and color…",
      "Visibility…",
      "History…",
      "Archive…",
      "Delete app…",
    ]);
  });

  it("adds Lock for the owner, and Owner for an admin", async () => {
    await open({ can: ADMIN });
    expect(items()).toEqual([
      "Pin to Home",
      "Copy link",
      "Rename…",
      "Edit description…",
      "Icon and color…",
      "Visibility…",
      "Owner…",
      "Lock…",
      "History…",
      "Archive…",
      "Delete app…",
    ]);
  });

  it("offers Unlock for a locked app, and Owner alone to an admin with the viewer role", async () => {
    await open({ can: { lock: true, setOwner: true }, app: { ...SALES, locked: true } });
    expect(items()).toEqual(["Pin to Home", "Copy link", "Owner…", "Unlock…"]);
  });
});

describe("closing a dialog", () => {
  it.each(["Cancel", "Escape"])(
    "gives focus back to the menu's button after %s, as its items are gone",
    async (how) => {
      await open({ can: EDITOR });
      const item = screen.getByRole("menuitem", { name: "Rename…" });
      item.focus();
      choose("Rename…");
      const dialog = await screen.findByRole("dialog", { name: "Rename Weekly sales" });
      if (how === "Escape") {
        fireEvent.keyDown(dialog, { key: "Escape" });
      } else {
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      }
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Settings" }));
      });
    },
  );
});

describe("Pin to Home", () => {
  it("unpins a pinned app", async () => {
    const unpinApp = vi.fn(async () => Promise.resolve([]));
    const props = await open({ pinned: true }, { unpinApp });
    choose("Unpin from Home");
    await waitFor(() => {
      expect(props.onPinned).toHaveBeenCalledWith([]);
    });
    expect(unpinApp).toHaveBeenCalledWith("sales");
  });

  it("won't pin again after reopening the menu during a pin", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<Api["pinApp"]>>>();
    const pinApp = vi.fn(async () => pending.promise);
    await open({}, { pinApp });
    choose("Pin to Home");
    await openMenu();
    const pin = screen.getByRole("menuitem", { name: "Pin to Home" });
    expect(pin.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pin);
    expect(pinApp).toHaveBeenCalledOnce();
    pending.resolve([]);
    await waitFor(() => {
      expect(pin.hasAttribute("aria-disabled")).toBe(false);
    });
  });

  it("says why a pin failed", async () => {
    const message = "Pins are kept in the stack's database, and this Dipper has none set.";
    await open({}, { pinApp: failing(message, "not_set_up") });
    choose("Pin to Home");
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe(message);
    });
  });
});

describe("Copy link", () => {
  function clipboard(fails = false) {
    return vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async () => (fails ? Promise.reject(new Error("denied")) : undefined));
  }

  it("copies the page's address with its input values on the app's own page", async () => {
    const writeText = clipboard();
    await open({ current: true });
    choose("Copy link");
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Link copied");
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/apps/sales?channel=web`);
  });

  it("copies the app's plain link from a row", async () => {
    const writeText = clipboard();
    await open();
    choose("Copy link");
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/apps/sales`);
    });
  });

  it("says when the browser won't copy", async () => {
    clipboard(true);
    await open();
    choose("Copy link");
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/Couldn't copy the link/);
    });
  });
});

describe("Icon and color", () => {
  it("moves and picks a color with the arrows, with one Tab stop", async () => {
    await open({ can: EDITOR });
    choose("Icon and color…");
    const colors = within(await screen.findByRole("radiogroup", { name: "Color" }));
    const empty = colors.getByRole("radio", { name: "No color" });
    empty.focus();
    expect(colors.getAllByRole("radio").filter((radio) => radio.tabIndex === 0)).toEqual([empty]);
    fireEvent.keyDown(empty, { key: "ArrowLeft" });
    const last = colors.getAllByRole("radio").at(-1);
    if (last === undefined) {
      throw new Error("Missing the last color.");
    }
    await waitFor(() => {
      expect(document.activeElement).toBe(last);
      expect(colors.getByRole("radio", { checked: true })).toBe(last);
    });
  });

  it("sets the icon and color picked, and shows the ones it has", async () => {
    const dressed = changed({ icon: "shopping-cart", color: "teal" });
    const setAppIcon = vi.fn(async () => Promise.resolve(dressed));
    const app = { ...SALES, icon: "tag" as const };
    const props = await open({ can: EDITOR, app }, { setAppIcon });
    choose("Icon and color…");
    const dialog = await screen.findByRole("dialog", { name: "Icon and color for Weekly sales" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    expect(within(dialog).getByRole("radio", { name: "Tag" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(
      within(dialog).getByRole("radio", { name: "No color" }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Shopping cart" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Teal" }));
    fireEvent.click(save);
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledWith(dressed);
    });
    expect(setAppIcon).toHaveBeenCalledWith("sales", { icon: "shopping-cart", color: "teal" });
  });
});

describe("Rename", () => {
  it("enables Rename only for a new title and saves it without surrounding spaces", async () => {
    const renamed = changed({ title: "Sales by week" });
    const renameApp = vi.fn(async () => Promise.resolve(renamed));
    const props = await open({ can: EDITOR }, { renameApp });
    choose("Rename…");
    const dialog = await screen.findByRole("dialog", { name: "Rename Weekly sales" });
    const title = within(dialog).getByLabelText("Title");
    expect(title.getAttribute("maxlength")).toBe("120");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    expect(rename).toHaveProperty("disabled", true);
    fireEvent.change(title, { target: { value: "  " } });
    expect(rename).toHaveProperty("disabled", true);
    fireEvent.change(title, { target: { value: "  Sales by week " } });
    fireEvent.click(rename);
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledWith(renamed);
    });
    expect(renameApp).toHaveBeenCalledWith("sales", "Sales by week");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("shows the command's refusal and stays open", async () => {
    const props = await open({ can: EDITOR }, { renameApp: failing(SIGN_IN, "forbidden") });
    choose("Rename…");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Sales" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(SIGN_IN);
    expect(props.onChanged).not.toHaveBeenCalled();
    expect(within(screen.getByRole("dialog")).getByLabelText("Title")).toHaveProperty(
      "value",
      "Sales",
    );
  });
});

describe("Visibility", () => {
  const getAccess = async () => Promise.resolve(ACCESS);

  it("shares a restricted app with the groups ticked, each with its description", async () => {
    const shared = changed({ groups: ["finance", "marketing"] });
    const setAppVisibility = vi.fn(async () => Promise.resolve(shared));
    const props = await open({ can: EDITOR }, { getAccess, setAppVisibility });
    choose("Visibility…");
    const dialog = await screen.findByRole("dialog", { name: "Who sees Weekly sales" });
    const finance = await within(dialog).findByRole("checkbox", { name: /finance/ });
    expect(finance.getAttribute("aria-checked")).toBe("true");
    expect(within(dialog).getByText("Ads")).toBeDefined();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /marketing/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledWith(shared);
    });
    expect(setAppVisibility).toHaveBeenCalledWith("sales", {
      visibility: "restricted",
      groups: ["finance", "marketing"],
    });
  });

  it("shares the app with the whole workspace, naming no groups", async () => {
    const setAppVisibility = vi.fn(async () =>
      Promise.resolve(changed({ visibility: "workspace" })),
    );
    await open({ can: EDITOR }, { getAccess, setAppVisibility });
    choose("Visibility…");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Workspace/ }));
    expect(within(dialog).getByText(/Everyone who can sign in/)).toBeDefined();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(setAppVisibility).toHaveBeenCalledWith("sales", { visibility: "workspace" });
    });
  });

  it("shows why the command refused groups too wide for the app's data", async () => {
    const message =
      "The app's datasets use orders.cogs, which marketing can't query, so marketing would see Restricted boxes.";
    await open({ can: EDITOR }, { getAccess, setAppVisibility: failing(message, "invalid_input") });
    choose("Visibility…");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("checkbox", { name: /marketing/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(message);
  });
});

describe("Owner", () => {
  it("hands the app to the person picked", async () => {
    const setAppOwner = vi.fn(async () => Promise.resolve(changed({ owner: "omar@acme.com" })));
    const props = await open(
      { can: ADMIN },
      { getAccess: async () => Promise.resolve(ACCESS), setAppOwner },
    );
    choose("Owner…");
    const dialog = await screen.findByRole("dialog", { name: "Owner of Weekly sales" });
    const owner = within(dialog).getByLabelText("Owner");
    await waitFor(() => {
      expect(owner.hasAttribute("disabled")).toBe(false);
    });
    fireEvent.keyDown(owner, { key: "ArrowDown" });
    const people = screen.getAllByRole("option");
    expect(people.map((option) => option.textContent)).toEqual(ACCESS.people);
    fireEvent.click(screen.getByRole("option", { name: "omar@acme.com" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledTimes(1);
    });
    expect(setAppOwner).toHaveBeenCalledWith("sales", "omar@acme.com");
  });
});

describe("Lock and Archive", () => {
  it("locks the app once confirmed, saying who can then edit it", async () => {
    const lockApp = vi.fn(async () => Promise.resolve(changed({ locked: true })));
    const props = await open({ can: OWNER }, { lockApp });
    choose("Lock…");
    const dialog = await screen.findByRole("dialog", { name: "Lock Weekly sales?" });
    expect(dialog.textContent).toContain("Only its owner and admins can then edit and publish it.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Lock" }));
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledWith(changed({ locked: true }));
    });
    expect(lockApp).toHaveBeenCalledWith("sales");
  });

  it("unlocks a locked app", async () => {
    const unlockApp = vi.fn(async () => Promise.resolve(changed({ locked: false })));
    await open({ can: OWNER, app: { ...SALES, locked: true } }, { unlockApp });
    choose("Unlock…");
    const dialog = await screen.findByRole("dialog", { name: "Unlock Weekly sales?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => {
      expect(unlockApp).toHaveBeenCalledWith("sales");
    });
  });

  it("archives the app once confirmed, saying it can be undone", async () => {
    const archived = changed({ archived: { by: "li@acme.com", at: "2026-11-10T14:00:00.000Z" } });
    const archiveApp = vi.fn(async () => Promise.resolve(archived));
    const props = await open({ can: EDITOR }, { archiveApp });
    choose("Archive…");
    const dialog = await screen.findByRole("dialog", { name: "Archive Weekly sales?" });
    expect(dialog.textContent).toMatch(/disappears for everyone.*can restore it/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(props.onArchived).toHaveBeenCalledWith(archived);
    });
    expect(archiveApp).toHaveBeenCalledWith("sales");
  });

  it("offers Restore in place of Pin and restores an archived app only once", async () => {
    const pending = Promise.withResolvers<AppSummary>();
    const restoreApp = vi.fn<Api["restoreApp"]>(async () => pending.promise);
    const archived = { ...SALES, archived: { by: "li@acme.com", at: "2026-11-10T14:00:00.000Z" } };
    const props = await open({ can: { restore: true }, app: archived }, { restoreApp });
    expect(items()).toEqual(["Copy link", "Restore"]);
    choose("Restore");
    await openMenu();
    const restore = screen.getByRole("menuitem", { name: "Restore" });
    expect(restore.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(restore);
    expect(restoreApp).toHaveBeenCalledExactlyOnceWith("sales");
    expect(props.onChanged).not.toHaveBeenCalled();
    const restored = changed({});
    pending.resolve(restored);
    await waitFor(() => {
      expect(props.onChanged).toHaveBeenCalledExactlyOnceWith(restored);
    });
  });
});
