// Unit tests for document block snapshot diffing used by Undo (Cmd+Z) and Redo (Cmd+Y).
import type { DocumentBlock } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { diffBlockOps, focusIdAfterHistory } from "./block-history.ts";

describe("diffBlockOps", () => {
  it("emits a single update op for text or block-type changes", () => {
    const from: DocumentBlock[] = [{ id: "b1", type: "heading", level: 1, text: "Title" }];
    const to: DocumentBlock[] = [{ id: "b1", type: "text", text: "Title" }];
    expect(diffBlockOps(from, to)).toEqual([
      { op: "document.block.update", id: "b1", set: { type: "text", level: null } },
    ]);
  });

  it("clears removed commentary with null", () => {
    const component = { id: "c1", type: "table", dataset: "sales" } as const;
    const plain: DocumentBlock = { id: "b1", type: "component", component };
    expect(diffBlockOps([{ ...plain, aside: "East led." }], [plain])).toEqual([
      { op: "document.block.update", id: "b1", set: { aside: null } },
    ]);
  });

  it("reverses a split-on-enter and redoes it cleanly", () => {
    const before: DocumentBlock[] = [{ id: "b1", type: "text", text: "Hello world" }];
    const after: DocumentBlock[] = [
      { id: "b1", type: "text", text: "Hello" },
      { id: "b2", type: "text", text: " world" },
    ];
    expect(diffBlockOps(after, before)).toEqual([
      { op: "document.block.remove", id: "b2" },
      { op: "document.block.update", id: "b1", set: { text: "Hello world" } },
    ]);
    expect(diffBlockOps(before, after)).toEqual([
      { op: "document.block.update", id: "b1", set: { text: "Hello" } },
      { op: "document.block.add", position: 1, block: { id: "b2", type: "text", text: " world" } },
    ]);
  });

  it("emits move ops for reordered blocks and restores all blocks after clearAll", () => {
    const b1: DocumentBlock = { id: "b1", type: "heading", level: 2, text: "Summary" };
    const b2: DocumentBlock = { id: "b2", type: "divider" };
    const b3: DocumentBlock = { id: "b3", type: "bullet", text: "Item one" };
    const original: DocumentBlock[] = [b1, b2, b3];
    const reordered: DocumentBlock[] = [b3, b1, b2];
    expect(diffBlockOps(reordered, original)).toEqual([
      { op: "document.block.move", id: "b1", position: 0 },
      { op: "document.block.move", id: "b2", position: 1 },
    ]);

    const cleared: DocumentBlock[] = [{ id: "b4", type: "text", text: "" }];
    expect(diffBlockOps(cleared, original)).toEqual([
      { op: "document.block.remove", id: "b4" },
      { op: "document.block.add", position: 0, block: b1 },
      { op: "document.block.add", position: 1, block: b2 },
      { op: "document.block.add", position: 2, block: b3 },
    ]);
    expect(focusIdAfterHistory(cleared, original)).toBe("b1");
  });
});
