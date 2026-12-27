import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { MemoryReceipt, type LiveMemoryReceipt } from "./memory-receipt.tsx";

describe("MemoryReceipt (#1154)", () => {
  it("expands to show what was saved and supports Edit and Undo", async () => {
    const live: LiveMemoryReceipt = {
      action: "updated",
      category: "store",
      value: "US and Canada",
      previousValue: "US store",
      revision: 2,
    };
    const loadReceipt = vi.fn(async () => Promise.resolve(live));
    const onEdit = vi.fn(async (_category: string, value: string) =>
      Promise.resolve({ ...live, previousValue: live.value, value, revision: 3 }),
    );
    const onUndo = vi.fn(async () => Promise.resolve({ action: "restored" as const }));

    render(
      <MemoryReceipt
        action="updated"
        category="store"
        revision={2}
        loadReceipt={loadReceipt}
        onEdit={onEdit}
        onUndo={onUndo}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Updated memory/ }));
    expect(await screen.findByText("store: US store → US and Canada")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Preference value"), {
      target: { value: "UK store" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("store: US and Canada → UK store")).toBeDefined();
    expect(onEdit).toHaveBeenCalledWith("store", "UK store");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Change undone.")).toBeDefined();
    expect(onUndo).toHaveBeenCalledWith("store");
  });

  it("cannot recover erased content when expanding a receipt for a forgotten preference", async () => {
    const loadReceipt = vi.fn(async () => Promise.resolve(null));
    render(
      <MemoryReceipt
        action="added"
        category="segment"
        revision={1}
        loadReceipt={loadReceipt}
        onEdit={vi.fn()}
        onUndo={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Added to memory/ }));
    expect(await screen.findByText("This memory was forgotten.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
