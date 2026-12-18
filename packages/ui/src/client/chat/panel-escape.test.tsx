// Escape in the chat panel: it closes what is open over the panel first, then hands the keyboard
// to the page, with the panel left open.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

describe("Escape in the chat panel", () => {
  it("Escape leaves the chat open and hands the keyboard to the page", async () => {
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    fireEvent.keyDown(box, { key: "Escape" });
    const page = screen.getByRole("main").parentElement;
    expect(document.activeElement).toBe(page);
    expect(screen.getByRole("textbox", { name: "Ask a question…" })).toBe(box);
  });

  it("Escape first closes a list open over the ask box", async () => {
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    typeIn(box, "Why did @");
    expect(screen.getByRole("listbox", { name: "Things to mention" })).toBeDefined();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(document.activeElement).not.toBe(box);
  });

  it("Escape leaves the box in a browser, where the editor keeps the key from the page", async () => {
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    // With its key code, as a browser sends it, the editor prevents the Escape's default.
    fireEvent.keyDown(box, { key: "Escape", keyCode: 27 });
    expect(document.activeElement).toBe(screen.getByRole("main").parentElement);
  });

  it("Escape in a chat that fills the page takes the keyboard out of the box, so G keys work", async () => {
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }));
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    fireEvent.keyDown(box, { key: "Escape" });
    const panel = screen.getByRole("complementary", { name: "Ask Dipper" });
    expect(document.activeElement).toBe(panel);
    // The chat still fills the page: it offers to restore the popup, not to expand.
    expect(screen.getByRole("button", { name: "Restore chat popup" })).toBeDefined();
    fireEvent.keyDown(panel, { key: "g" });
    expect(screen.getByRole("status")).toBeDefined();
  });
});
