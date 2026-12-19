// Images in the chat panel (concept/chat.md#images): a pasted image goes with the message, shows
// in the person's bubble, and is sent again with the message when its send failed.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { spyOnGetter, stubGlobal, mocked } from "../../../../../scripts/test/stubs.ts";
import { ApiError } from "../api.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { fakeChat, show, type FakeChat } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
  // happy-dom draws nothing. A small image goes as it is, once the browser has measured it.
  stubGlobal("createImageBitmap", async () =>
    Promise.resolve({ width: 10, height: 10, close: () => undefined }),
  );
});

/** A chat whose AI model reads images, or not. */
function chatThat(sees: boolean): FakeChat {
  const chat = fakeChat();
  return { ...chat, api: { ...chat.api, images: async () => Promise.resolve(sees) } };
}

/** Opens the panel, and pastes a PNG into its ask box once the page knows the model reads them. */
async function pasteInPanel(chat: FakeChat): Promise<HTMLElement> {
  show(chat);
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(window, { key: "j", metaKey: true });
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  // Until the page has heard that the AI model reads images, a paste is refused with a note.
  let taken = false;
  await waitFor(() => {
    if (!taken) {
      fireEvent.paste(box, {
        clipboardData: {
          files: [new File(["png"], "shot.png", { type: "image/png" })],
          getData: () => "",
          types: ["Files"],
        },
      });
      taken = screen.queryByText("This AI model can't read images.") === null;
    }
    expect(taken).toBe(true);
  });
  await screen.findByRole("img", { name: "Image 1" });
  return box;
}

describe("images in the chat panel", () => {
  it("sends a pasted image with the message and shows it in the bubble", async () => {
    const chat = chatThat(true);
    const box = await pasteInPanel(chat);
    typeIn(box, "What is this?");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalled();
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    expect(chat.sent[0]).toMatchObject({
      text: "What is this?",
      images: [{ mimeType: "image/png", base64: btoa("png") }],
    });
    const shown = within(screen.getByRole("list", { name: "Images" }));
    expect(shown.getByRole("img").getAttribute("src")).toBe(`data:image/png;base64,${btoa("png")}`);
  });

  it("sends the image again with a message that failed, under the same ID", async () => {
    const chat = chatThat(true);
    mocked(chat.api.send).mockRejectedValueOnce(new ApiError("Dipper didn't answer."));
    const box = await pasteInPanel(chat);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalled();
    });
    chat.open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    const calls = mocked(chat.api.send).mock.calls.map(([, message]) => message);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ text: "", images: [{ mimeType: "image/png" }] });
    expect(calls[1]?.requestId).toBe(calls[0]?.requestId);
  });

  it("does not offer a text-only PI retry when the failed message includes an image", async () => {
    spyOnGetter(window, "dipperSupportImage").mockReturnValue(async () =>
      Promise.resolve(new Blob()),
    );
    const chat = chatThat(true);
    mocked(chat.api.send).mockRejectedValueOnce(new ApiError("Dipper didn't answer."));
    const box = await pasteInPanel(chat);
    typeIn(box, "Explain this image.");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalled();
    });
    chat.open();
    await screen.findByText("Dipper didn't answer.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("takes no image when the AI model can't read one", async () => {
    const chat = chatThat(false);
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    fireEvent.paste(box, {
      clipboardData: {
        files: [new File(["png"], "shot.png", { type: "image/png" })],
        getData: () => "",
        types: ["Files"],
      },
    });
    expect(screen.getByRole("status").textContent).toBe("This AI model can't read images.");
  });
});
