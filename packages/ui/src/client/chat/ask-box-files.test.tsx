// @vitest-environment happy-dom
// CSV files in the ask box (concept/data-stack.md#seeds): attaching, pasting, or dropping one adds
// it above the text by its name and size, and it is sent with the message, or alone. One too large
// is refused before it is sent.
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AskBox } from "./ask-box.tsx";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { MAX_FILE_BYTES } from "@dipper/agent/browser";

const TEXT = "store,region\ns1,north\n";
const STORES = { name: "stores.csv", base64: Buffer.from(TEXT).toString("base64") };

function show({ sees = true }: { readonly sees?: boolean } = {}) {
  const onSend = vi.fn();
  render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, seesImages: sees }}>
      <AskBox placeholder="Ask a question…" onSend={onSend} />
    </ChatCatalogProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  return { box, onSend };
}

const csv = (name = "stores.csv", type = "text/csv"): File => new File([TEXT], name, { type });

function paste(box: HTMLElement, files: readonly File[]): void {
  fireEvent.paste(box, { clipboardData: { files, getData: () => "", types: ["Files"] } });
}

const chips = async (count: number) => {
  const list = await screen.findByRole("list", { name: "Files to send" });
  expect(list.querySelectorAll("li")).toHaveLength(count);
  return list;
};

describe("CSV files in the ask box", () => {
  it("shows a pasted CSV file by its name and size and sends it with the message", async () => {
    const { box, onSend } = show();
    paste(box, [csv()]);
    const list = await chips(1);
    expect(list.textContent).toBe("stores.csv22 bytes");
    typeIn(box, "Keep this");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith({ text: "Keep this", files: [STORES] });
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
  });

  it("takes a CSV file by its name when the browser gives it no type, even with no images", async () => {
    const { box, onSend } = show({ sees: false });
    paste(box, [csv("stores.CSV", "")]);
    await chips(1);
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith({
      text: "",
      files: [{ ...STORES, name: "stores.CSV" }],
    });
  });

  it("attaches a CSV file picked with the attach button", async () => {
    show();
    const input = screen.getByLabelText("Files to attach");
    expect(input.getAttribute("accept")).toContain(".csv");
    fireEvent.change(input, { target: { files: [csv()] } });
    await chips(1);
  });

  it("takes a CSV file dropped on the box, and removes it", async () => {
    const { box } = show();
    const container = box.closest("div.relative");
    if (container === null) {
      throw new Error("The ask box has no container.");
    }
    fireEvent.drop(container, { dataTransfer: { files: [csv()], types: ["Files"] } });
    await chips(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove stores.csv" }));
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
  });

  it("refuses a file over the cap before it is sent", () => {
    const { box } = show();
    const big = csv("big.csv");
    Object.defineProperty(big, "size", { value: MAX_FILE_BYTES + 1 });
    paste(box, [big]);
    expect(screen.getByRole("status").textContent).toBe(
      "big.csv is 2 MB. An attached CSV file holds up to 2 MB.",
    );
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
  });

  it("takes two files and says a third is one too many", async () => {
    const { box } = show();
    paste(box, [csv("a.csv"), csv("b.csv"), csv("c.csv")]);
    await chips(2);
    expect(screen.getByRole("status").textContent).toBe("A message holds up to 2 CSV files.");
  });
});
