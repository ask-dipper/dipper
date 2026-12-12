import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { ApiError } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { PeopleCommands } from "../../stack-api.ts";
import { MAYA } from "../../../../stories/sample.ts";
import { SettingsPage } from "./settings.tsx";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";

function show(commands: Partial<PeopleCommands> = {}) {
  const api = fakeApi({ listAccess: async () => Promise.resolve(ACCESS), ...commands });
  render(<SettingsPage section="groups" session={MAYA} api={api} />);
}

const tagsOf = (entry: HTMLElement, label: string): string[] =>
  within(within(entry).getByText(label).parentElement ?? entry)
    .queryAllByRole("listitem")
    .map((tag) => tag.textContent);

test("lists each group with its people and scopes, and each scope with who holds it", async () => {
  show();
  const groups = await screen.findByRole("region", { name: "Groups" });
  const finance = within(groups).getByRole("listitem", { name: "finance" });
  expect(within(finance).getByText("1 person")).toBeTruthy();
  expect(within(finance).getByRole("button", { name: "Describe finance" }).textContent).toBe(
    "Margins",
  );
  expect(tagsOf(finance, "People")).toEqual(["maya@acme.com"]);
  expect(within(groups).getByRole("button", { name: "Scopes finance carries" }).textContent).toBe(
    "profitability",
  );

  const scopes = screen.getByRole("region", { name: "Scopes" });
  const lake = within(scopes).getByRole("listitem", { name: "lake" });
  expect(within(lake).getByText("Built in")).toBeTruthy();
  expect(within(lake).getByText("Nobody yet")).toBeTruthy();
  const profitability = within(scopes).getByRole("listitem", { name: "profitability" });
  expect(tagsOf(profitability, "Held by")).toEqual(["everyone in finance"]);
});

test("a description opens in a box: Escape puts it back, and Cmd+Enter saves it", async () => {
  const describeNamed = vi.fn(async () => Promise.resolve({}));
  show({ describeNamed });
  fireEvent.click(await screen.findByRole("button", { name: "Describe finance" }));
  const box = screen.getByRole("textbox", { name: "What finance is for" });
  fireEvent.change(box, { target: { value: "Discard me" } });
  fireEvent.keyDown(box, { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "What finance is for" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Describe finance" }));
  const again = screen.getByRole("textbox", { name: "What finance is for" });
  expect(again).toHaveProperty("value", "Margins");
  expect(describeNamed).not.toHaveBeenCalled();
  fireEvent.change(again, { target: { value: "  Margins, COGS, and the planner " } });
  fireEvent.keyDown(again, { key: "Enter", metaKey: true });
  expect(describeNamed).toHaveBeenCalledWith(
    { kind: "group", name: "finance" },
    "Margins, COGS, and the planner",
  );
});

test("adds a group, changes what a scope shows, and has a group carry a scope", async () => {
  const createHolding = vi.fn(async () => Promise.resolve({}));
  const describeNamed = vi.fn(async () => Promise.resolve({}));
  const setHolding = vi.fn(async () => Promise.resolve({}));
  show({ createHolding, describeNamed, setHolding });
  const groups = await screen.findByRole("region", { name: "Groups" });
  const add = within(groups).getByRole<HTMLButtonElement>("button", { name: "Add group" });
  fireEvent.change(within(groups).getByRole("textbox", { name: "New group" }), {
    target: { value: "Brand" },
  });
  expect(add.disabled).toBe(true);
  fireEvent.change(within(groups).getByRole("textbox", { name: "What the new group is for" }), {
    target: { value: "Brand team" },
  });
  fireEvent.click(add);
  expect(createHolding).toHaveBeenCalledWith({ kind: "group", name: "brand" }, "Brand team");

  fireEvent.click(screen.getByRole("button", { name: "Describe lake" }));
  fireEvent.change(screen.getByRole("textbox", { name: "What lake shows" }), {
    target: { value: "Raw tables" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(describeNamed).toHaveBeenCalledWith({ kind: "scope", name: "lake" }, "Raw tables");

  fireEvent.click(within(groups).getByRole("button", { name: "Scopes marketing carries" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /^pii/ }));
  expect(setHolding).toHaveBeenCalledWith(
    { kind: "scope", name: "pii", groups: ["marketing"] },
    true,
  );
});

test("creates a group only once while the request is pending", async () => {
  const createHolding = vi.fn<PeopleCommands["createHolding"]>(
    async () => new Promise(() => undefined),
  );
  show({ createHolding });
  const name = await screen.findByRole("textbox", { name: "New group" });
  fireEvent.change(name, { target: { value: "brand" } });
  fireEvent.change(screen.getByRole("textbox", { name: "What the new group is for" }), {
    target: { value: "Brand team" },
  });
  const form = name.closest("form");
  if (form === null) {
    throw new Error("Missing new group form.");
  }
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(createHolding).toHaveBeenCalledOnce();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add group" }).disabled).toBe(true);
});

test("creates a scope carried by the group whose picker is open", async () => {
  const createHolding = vi.fn(async () => Promise.resolve({}));
  show({ createHolding });
  const picker = await screen.findByRole("button", { name: "Scopes marketing carries" });
  fireEvent.click(picker);
  fireEvent.change(await screen.findByRole("textbox", { name: "Find or add a scope" }), {
    target: { value: "Regional" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "What regional is for" }), {
    target: { value: " Regional sales " },
  });
  expect(createHolding).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add the scope regional" }));
  expect(createHolding).toHaveBeenCalledExactlyOnceWith(
    { kind: "scope", name: "regional", groups: ["marketing"] },
    "Regional sales",
  );
  expect(screen.queryByRole("textbox", { name: "Find or add a scope" })).toBeNull();
});

async function pick(group: string, item: RegExp): Promise<void> {
  fireEvent.keyDown(await screen.findByRole("button", { name: `More for ${group}` }), {
    key: "Enter",
  });
  await screen.findByRole("menu");
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

test("renames a group from its menu, once the new name is free, and reads the list again", async () => {
  const renameNamed = vi.fn(async () => Promise.resolve({}));
  const listAccess = vi.fn(async () => Promise.resolve(ACCESS));
  show({ renameNamed, listAccess });
  await pick("finance", /Rename/);
  const dialog = await screen.findByRole("dialog", { name: "Rename finance" });
  const name = within(dialog).getByRole("textbox", { name: /New name/ });
  const rename = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Rename" });
  expect(rename.disabled).toBe(true);
  fireEvent.change(name, { target: { value: "pii" } });
  expect(within(dialog).getByText("pii is taken. Pick another name.")).toBeTruthy();
  expect(rename.disabled).toBe(true);
  fireEvent.change(name, { target: { value: "Money" } });
  fireEvent.click(rename);
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(renameNamed).toHaveBeenCalledWith({ kind: "group", name: "finance" }, "money");
  expect(listAccess).toHaveBeenCalledTimes(2);
});

test("a refused removal says why in the dialog and keeps it open", async () => {
  const removeNamed = vi.fn(async () =>
    Promise.reject(
      new ApiError("events.yaml has an event only for finance. Change it first.", {
        code: "conflict",
      }),
    ),
  );
  show({ removeNamed });
  await pick("finance", /Remove/);
  const dialog = await screen.findByRole("dialog", { name: "Remove finance?" });
  expect(dialog.textContent).toContain("The 1 person in it stops seeing what only finance opened.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove finance" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain("events.yaml");
  expect(removeNamed).toHaveBeenCalledWith({ kind: "group", name: "finance" });
});

test("removes a scope from its menu, saying who stops holding it; a built-in scope has no menu", async () => {
  const removeNamed = vi.fn(async () => Promise.resolve({}));
  show({ removeNamed });
  expect(await screen.findByRole("button", { name: "More for profitability" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "More for pii" })).toBeNull();
  await pick("profitability", /Remove/);
  const dialog = await screen.findByRole("dialog", { name: "Remove profitability?" });
  expect(dialog.textContent).toContain("The 1 person who holds it no longer will.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove profitability" }));
  await waitFor(() => {
    expect(removeNamed).toHaveBeenCalledWith({ kind: "scope", name: "profitability" });
  });
});
