// Images in the ask box (concept/chat.md#images): pasting or dropping one adds it above the text,
// and it is sent with the message, or alone.
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { AskBox } from "./ask-box.tsx";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import type { Shrink } from "./shrink-image.ts";

const PNG = { mimeType: "image/png" as const, base64: "iVBORw0KGgo=" };

/** Stands in for the browser's drawing, which happy-dom has none of. */
const shrink: Shrink = async () => Promise.resolve(PNG);

function show({
  sees = true,
  shrinks = shrink,
  onNew,
}: {
  readonly sees?: boolean;
  readonly shrinks?: Shrink;
  readonly onNew?: () => void;
} = {}) {
  const onSend = vi.fn();
  render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, seesImages: sees }}>
      <AskBox placeholder="Ask a question…" onSend={onSend} shrink={shrinks} onNew={onNew} />
    </ChatCatalogProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  return { box, onSend };
}

const file = (name: string, type: string): File => new File(["x"], name, { type });

function paste(box: HTMLElement, files: readonly File[]): void {
  fireEvent.paste(box, { clipboardData: { files, getData: () => "", types: ["Files"] } });
}

const images = async (count: number) => {
  const found = await screen.findAllByRole("img");
  expect(found).toHaveLength(count);
  return found;
};

describe("images in the ask box", () => {
  it("waits for a pasted image, shows it, and sends it with the message", async () => {
    const ready = Promise.withResolvers<Awaited<ReturnType<Shrink>>>();
    const { box, onSend } = show({ shrinks: async () => ready.promise });
    typeIn(box, "What is this?");
    paste(box, [file("shot.png", "image/png")]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("Preparing image…");
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    await act(async () => {
      ready.resolve(PNG);
      await ready.promise;
    });
    const [image] = await images(1);
    expect(image?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      typed: "What is this?",
      text: "What is this?",
      images: [PNG],
    });
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("doesn't carry a pending image into a new chat", async () => {
    const ready = Promise.withResolvers<Awaited<ReturnType<Shrink>>>();
    const onNew = vi.fn();
    const { box, onSend } = show({ shrinks: async () => ready.promise, onNew });
    paste(box, [file("shot.png", "image/png")]);
    typeIn(box, "/new");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onNew).toHaveBeenCalledTimes(1);
    await act(async () => {
      ready.resolve(PNG);
      await ready.promise;
    });
    typeIn(box, "What was revenue last week?");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith({
      typed: "What was revenue last week?",
      text: "What was revenue last week?",
    });
  });

  it("sends an image with no text", async () => {
    const { box, onSend } = show();
    const button = screen.getByRole("button", { name: "Send" });
    expect(button).toHaveProperty("disabled", true);
    paste(box, [file("shot.png", "image/png")]);
    await images(1);
    expect(button).toHaveProperty("disabled", false);
    fireEvent.click(button);
    expect(onSend).toHaveBeenCalledWith({ text: "", images: [PNG] });
  });

  it("takes an image dropped beside the text, then has nothing to send after removal", async () => {
    show();
    const send = screen.getByRole("button", { name: "Send" });
    const dataTransfer = { files: [file("a.jpg", "image/jpeg")], types: ["Files"] };
    expect(fireEvent.drop(send, { dataTransfer })).toBe(false);
    await images(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove image 1" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(send).toHaveProperty("disabled", true);
  });

  it("sends only the text when pasted files have unsupported or missing types", () => {
    const { box, onSend } = show();
    typeIn(box, "What is this?");
    paste(box, [
      file("report.pdf", "application/pdf"),
      file("a.svg", "image/svg+xml"),
      file("b.png", ""),
    ]);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      typed: "What is this?",
      text: "What is this?",
    });
  });

  it("takes PNG, JPEG, WebP and GIF images and says a fifth is one too many", async () => {
    const { box } = show();
    paste(box, [
      file("a.png", "image/png"),
      file("b.jpg", "image/jpeg"),
      file("c.webp", "image/webp"),
      file("d.gif", "image/gif"),
      file("e.png", "image/png"),
    ]);
    await images(4);
    expect(screen.getByRole("status").textContent).toBe("A message holds up to 4 images.");
  });

  it("says so when the AI model can't read images, and takes none", () => {
    const { box } = show({ sees: false });
    paste(box, [file("shot.png", "image/png")]);
    expect(screen.getByRole("status").textContent).toBe("This AI model can't read images.");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("says so when an image can't be made ready", async () => {
    const { box } = show({ shrinks: async () => Promise.reject(new Error("no")) });
    paste(box, [file("shot.png", "image/png")]);
    expect((await screen.findByRole("status")).textContent).toBe("That image couldn't be added.");
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
  });
});
