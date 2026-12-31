import type { PreferenceReceipt } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { MemoryReceipt } from "./memory-receipt.tsx";

const LIVE: PreferenceReceipt = {
  action: "updated",
  category: "store",
  title: "My stores",
  value: "US and Canada",
  previousValue: "US store",
  revision: 2,
  at: "2026-12-01T15:00:00.000Z",
};

const KEPT = {
  category: "store",
  title: "My stores",
  topics: ["Stores"],
  aliases: ["Shops"],
  value: "US and Canada",
  revision: 2,
  updatedAt: LIVE.at,
};
const remembering = (preferences: (typeof KEPT)[]) => async () =>
  Promise.resolve({ enabled: true, preferences, blockedCategories: [] });

it("opens to show what was saved, and lets the person change it or undo it", async () => {
  const editMemory = vi.fn(async (_category: string, value: string) =>
    Promise.resolve({ ...LIVE, previousValue: LIVE.value, value, revision: 3 }),
  );
  const undoMemory = vi.fn(async () => Promise.resolve({ undone: true }));
  const api = fakeApi({
    memoryReceipt: async () => Promise.resolve(LIVE),
    getMemory: remembering([{ ...KEPT, category: "segment", title: "Segments" }, KEPT]),
    editMemory,
    undoMemory,
  });
  render(<MemoryReceipt saved={{ action: "updated", category: "store", revision: 2 }} api={api} />);

  fireEvent.click(screen.getByRole("button", { name: /Updated what it remembers/ }));
  expect(await screen.findByText("US and Canada")).toBeDefined();
  expect(screen.getByText("My stores")).toBeDefined();
  expect(screen.getByText("Before: US store")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("What Dipper remembers"), {
    target: { value: "UK store" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("UK store")).toBeDefined();
  // Its title, topics and other names stay: the command drops any that are left out.
  expect(editMemory).toHaveBeenCalledWith("store", "UK store", KEPT);

  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Undone.")).toBeDefined();
  expect(undoMemory).toHaveBeenCalledWith("store");
});

it("doesn't save over a preference forgotten while its receipt was open", async () => {
  const editMemory = vi.fn(async () => Promise.resolve(LIVE));
  const api = fakeApi({
    memoryReceipt: async () => Promise.resolve(LIVE),
    getMemory: remembering([]),
    editMemory,
  });
  render(<MemoryReceipt saved={{ action: "updated", category: "store", revision: 2 }} api={api} />);
  fireEvent.click(screen.getByRole("button", { name: /Updated what it remembers/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Dipper no longer remembers this.")).toBeDefined();
  expect(editMemory).not.toHaveBeenCalled();
});

it("never brings back a forgotten preference from an old receipt", async () => {
  const api = fakeApi({ memoryReceipt: async () => Promise.resolve(null) });
  render(<MemoryReceipt saved={{ action: "added", category: "segment", revision: 1 }} api={api} />);
  fireEvent.click(screen.getByRole("button", { name: "Remembered for you" }));
  expect(await screen.findByText("Dipper no longer remembers this.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});
