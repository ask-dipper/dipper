import { describe, expect, it } from "vitest";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { memoryPins } from "../home/pins.ts";
import { playChoices, playPins, playRanges } from "./scenarios.ts";

describe("pins and Home choices in memory", () => {
  it("keep each person's pins in order, without duplicates", async () => {
    await expect(playPins(memoryPins())).resolves.toEqual({
      pinned: [
        { id: "weekly-sales", pinnedAt: "2026-11-18T12:00:00.000Z" },
        { id: "margins", pinnedAt: "2026-11-18T12:00:01.000Z" },
      ],
      pinnedAfterUnpin: [{ id: "margins", pinnedAt: "2026-11-18T12:00:01.000Z" }],
      pinnedByMaya: [{ id: "margins", pinnedAt: "2026-11-18T12:00:02.000Z" }],
    });
  });

  it("keep each person's choice of Home's metrics, until they go back to the default", async () => {
    await expect(playChoices(memoryHomeMetrics())).resolves.toEqual({
      never: undefined,
      first: ["sales.net_revenue", "orders.count"],
      second: ["orders.count", "sales.return_rate"],
      renamed: 1,
      third: ["orders.placed", "sales.return_rate"],
      cleared: undefined,
      maya: ["margins.gross_margin"],
    });
  });

  it("keep each person's weeks or months for Home apart from their metrics", async () => {
    await expect(playRanges(memoryHomeMetrics())).resolves.toEqual({
      never: undefined,
      first: { unit: "week", count: 4, current: false },
      second: { unit: "month", count: 1, current: true },
      afterMetrics: { unit: "month", count: 1, current: true },
      cleared: undefined,
      metrics: ["orders.count"],
      maya: { unit: "month", count: 12, current: true },
      all: ['{"metrics":["orders.count"]}', '{"range":{"unit":"month","count":12,"current":true}}'],
    });
  });
});
