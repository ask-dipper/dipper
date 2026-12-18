// A note's text in its Edit menu (concept/apps.md#hand-edits): Markdown the editor changes by hand,
// kept with one component.update op, which the card then shows.
import { App } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Value } from "typebox/value";
import { beforeEach, expect, it } from "bun:test";
import {
  startEditing,
  menuOf,
  pageApi,
  sentOps,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import { AppPage } from "./app-page.tsx";
import type { Api } from "../../api.ts";

async function editing(api: Api): Promise<void> {
  render(<AppPage id="sales" api={api} />);
  await startEditing();
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("shows the note's Markdown, and keeps new text when the box is left", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const text = within(await menuOf("Notes")).getByRole("textbox", { name: "Text" });
  expect(text).toHaveProperty("value", "Counts each **paid** order.");
  fireEvent.change(text, { target: { value: "## Orders\n\nCounts every order." } });
  fireEvent.blur(text);
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "notes",
    set: { text: "## Orders\n\nCounts every order." },
  });
});

it("keeps nothing when the text is the same, or on Escape, which closes the menu", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const text = within(await menuOf("Notes")).getByRole("textbox", { name: "Text" });
  fireEvent.blur(text);
  // Closing the menu leaves the box, which keeps nothing once Escape has put the old text back.
  text.focus();
  fireEvent.change(text, { target: { value: "Something else" } });
  fireEvent.keyDown(text, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Edit Notes" })).toBeNull();
  expect(editApp).not.toHaveBeenCalled();
});

it("draws the note's text as Markdown on its card", async () => {
  await editing(pageApi());
  const strong = await screen.findByText("paid", { selector: "strong" });
  expect(strong.closest("[data-tile]")?.getAttribute("data-tile")).toBe("notes");
});

it("keeps an untitled note free of a heading while editing and offers a title in the menu", async () => {
  const note = { id: "notes", type: "markdown", text: "Read me." };
  const app = Value.Parse(App, { id: "sales", title: "Sales", layout: { fill: note } });
  await editing(pageApi({}, app));
  const card = screen.getByText("Read me.").closest("[data-component]");
  expect(card?.querySelector("h2")).toBeNull();
  expect(within(await menuOf("note")).getByPlaceholderText("Add a title (optional)")).toBeDefined();
});

it("edits a note that fills the page", async () => {
  const note = { id: "notes", type: "markdown", title: "Notes", text: "Read me." } as const;
  const app = Value.Parse(App, { id: "sales", title: "Weekly sales", layout: { fill: note } });
  const editApp = sentOps(app);
  await editing(pageApi({ editApp }, app));
  const text = within(await menuOf("Notes")).getByRole("textbox", { name: "Text" });
  fireEvent.change(text, { target: { value: "Read this." } });
  fireEvent.blur(text);
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "notes",
    set: { text: "Read this." },
  });
});
