import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { PageProvider } from "../page.ts";
import { ExportMenu } from "./exports.tsx";
import { pageOf } from "../../../test/client/components/page.tsx";

const app: App = { id: "sales", title: "Sales", layout: [] };

/** Opens the export menu and picks an item. */
async function pick(item: string): Promise<HTMLElement> {
  fireEvent.keyDown(screen.getByRole("button", { name: /Export/ }), { key: "Enter" });
  const menuItem = await screen.findByRole("menuitem", { name: item });
  fireEvent.click(menuItem);
  return menuItem;
}

describe("ExportMenu", () => {
  it("says a CSV is on its way, and won't start the same download twice", async () => {
    let finish: (file: { filename: string; csv: Blob }) => void = () => undefined;
    const exportDataset = vi.fn(
      async () =>
        new Promise<{ filename: string; csv: Blob }>((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:csv");
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
    const page = pageOf(app, {}, { exportDataset });
    render(
      <PageProvider value={page}>
        <ExportMenu id="totals-table" dataset="totals" />
      </PageProvider>,
    );
    await pick("CSV");
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Preparing the CSV. A large one takes a few minutes.",
    );
    expect((await pick("CSV")).getAttribute("aria-disabled")).toBe("true");
    expect(exportDataset).toHaveBeenCalledOnce();
    finish({ filename: "sales-totals.csv", csv: new Blob(["Orders\r\n3\r\n"]) });
    await eventually(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });
  });
});
