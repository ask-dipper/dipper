import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const context = testContext({
  person: findPerson("people:\n  - { email: sam@acme.com, role: viewer }\n", "sam@acme.com"),
  cube: { apiUrl: "http://localhost:1", secret: "test" },
  repoDir,
  now: () => new Date("2026-11-18T12:00:00Z"),
});

describe("theme.get", () => {
  it("gives a viewer the chart variables for both modes and the mapped series colors", async () => {
    const envelope = await runCommand("theme.get", {}, context);
    // The fixture client names the dipper palette: the look-and-feel prototype's series colors,
    // with their own values in each mode.
    expect(envelope).toEqual({
      ok: true,
      result: {
        chart: {
          light: {
            "--chart-1": "#1f5fae",
            "--chart-2": "#b8801f",
            "--chart-3": "#548264",
            "--chart-4": "#7277b5",
            "--chart-5": "#3c8d90",
            "--chart-6": "#995b9d",
            "--chart-7": "#5c6a7d",
            "--chart-8": "#8a7a3a",
            "--chart-other": "#8e949d",
          },
          dark: {
            "--chart-1": "#4f9ef0",
            "--chart-2": "#daa442",
            "--chart-3": "#54946f",
            "--chart-4": "#b2b7fa",
            "--chart-5": "#5fc2c8",
            "--chart-6": "#c07fc4",
            "--chart-7": "#8c9bb2",
            "--chart-8": "#b0a25e",
            "--chart-other": "#606773",
          },
        },
        colors: {
          "loop_returns.return_outcome": { exchange: 3, gift_card: 4, refund: 6 },
          "paid_ads.platform": { Google: 2, Meta: 1, TikTok: 3 },
          "sales.sales_channel": { web: 1, pos: 2 },
        },
      },
    });
  });
});
