import { describe, expect, it } from "vitest";
import { displayBlocks, paginateBlocks } from "./routine-runs.ts";
import { keyedRows, ratedRows, rowsOf } from "./rows.ts";
import { EMPTY_VIEW } from "./state.ts";

describe("displayBlocks and paginateBlocks", () => {
  it("groups quiet run dividers with their steps and answer and stops at any boundary", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      conversation: "c-r",
      history: [
        {
          type: "dipper",
          text: "Dec 4 · 9:00 AM · Nothing new",
          at: "2026-12-04T14:00:00.000Z",
          quiet: true,
        },
        { type: "tool", callId: "c1", tool: "web.read" },
        { type: "tool_result", callId: "c1", ok: true },
        { type: "agent", text: "Nothing changed." },
        { type: "person", text: "Are you sure?" },
        { type: "agent", text: "Yes, still flat." },
        {
          type: "dipper",
          text: "Dec 5 · 9:00 AM · Nothing new",
          at: "2026-12-05T14:00:00.000Z",
          quiet: true,
        },
        { type: "agent", text: "Still quiet." },
        { type: "dipper", text: "Dec 6 · 9:00 AM — paused: Skipped for 7 days." },
      ],
    });
    const entries = keyedRows(rows, "c-r").map((entry, index) => ({ ...entry, index }));
    const blocks = displayBlocks(entries);
    expect(blocks.map((block) => block.kind)).toEqual(["quiet", "row", "row", "quiet", "row"]);

    const firstQuiet = blocks[0];
    if (firstQuiet?.kind !== "quiet") {
      throw new Error("Expected first block to be a quiet run");
    }
    expect(firstQuiet.divider.row.text).toBe("Dec 4 · 9:00 AM · Nothing new");
    expect(firstQuiet.entries.map((e) => e.index)).toEqual([1, 2]);
    expect(firstQuiet.entries.map((e) => e.row.kind)).toEqual(["steps", "answer"]);

    const secondQuiet = blocks[3];
    if (secondQuiet?.kind !== "quiet") {
      throw new Error("Expected fourth block to be a quiet run");
    }
    expect(secondQuiet.entries.map((e) => e.index)).toEqual([6]);
    expect(blocks[4]?.kind === "row" && blocks[4].entry.row.kind).toBe("dipper");

    // Conversation-wide answer indices remain unchanged despite collapsing quiet runs.
    const rated = ratedRows(rows, false);
    expect([...rated]).toEqual([
      [2, 0],
      [4, 1],
      [6, 2],
    ]);
  });

  it("paginates to the newest N runs while preserving original flat row indices", () => {
    const history = Array.from({ length: 7 }, (_, i) => [
      {
        type: "dipper" as const,
        text: `Dec ${String(i + 1)} · 9:00 AM`,
        at: `2026-12-0${String(i + 1)}T14:00:00.000Z`,
        ...(i < 4 ? { quiet: true } : {}),
      },
      { type: "agent" as const, text: `Reply ${String(i + 1)}` },
    ]).flat();
    const rows = rowsOf({ ...EMPTY_VIEW, conversation: "c-long", history });
    const entries = keyedRows(rows, "c-long").map((entry, index) => ({ ...entry, index }));
    const blocks = displayBlocks(entries);
    // 4 quiet runs (1 block each) + 3 full runs (divider + answer = 2 blocks each) = 10 blocks.
    expect(blocks).toHaveLength(10);

    const paged = paginateBlocks(blocks, 5);
    expect(paged.hiddenRuns).toBe(2);
    // Newest 5 runs = 2 quiet blocks (Dec 3, Dec 4) + 3 full runs (6 blocks) = 8 blocks.
    expect(paged.visible).toHaveLength(8);
    const firstVisible = paged.visible[0];
    if (firstVisible?.kind !== "quiet") {
      throw new Error("Expected first visible block to be a quiet run");
    }
    expect(firstVisible.divider.row.text).toBe("Dec 3 · 9:00 AM");
    expect(firstVisible.entries[0]?.index).toBe(5);

    const all = paginateBlocks(blocks, 10);
    expect(all.hiddenRuns).toBe(0);
    expect(all.visible).toHaveLength(10);
  });
});
