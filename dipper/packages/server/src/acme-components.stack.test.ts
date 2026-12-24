// Needs Chromium, but no stack. Draws Acme's custom components with made-up results, and checks the
// numbers they work out and what a person can do in them.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { sandboxPage } from "@dipper/core";
import type { Page } from "playwright";
import { openTestPage } from "../../../scripts/test/browser.ts";
import { createCustomBundler } from "./custom-bundler.ts";

const LAB = join(import.meta.dirname, "../../../fixtures/client/apps/component-lab/components");
const RANGE = { operator: "in_last", count: 90, unit: "day", completed: true };

type Rows = readonly Readonly<Record<string, string | number | null>>[];

const PROPS = {
  type: "dipper:props",
  seq: 1,
  datasets: {},
  inputs: { range: RANGE },
  defaults: { range: RANGE },
  loading: false,
  options: {},
  colors: {},
};

/** Draws one of the lab's components. The page is its own parent, so it hears what it tells it. */
async function draw(name: string, rows: Rows, more: object = {}): Promise<Page> {
  const files: Record<string, string> = {};
  for (const file of await readdir(join(LAB, name))) {
    files[file] = await readFile(join(LAB, name, file), "utf8");
  }
  const input = { kind: "component", id: "lab", entry: "index.tsx", files } as const;
  const page = await openTestPage();
  await page.setViewportSize({ width: 620, height: 400 });
  await page.setContent(sandboxPage(await createCustomBundler()(input)).html);
  const data = { columns: [], rows, dates: null, truncated: false, comparison: null, asOf: null };
  await page.evaluate(`
    window.told = [];
    addEventListener("message", ({ data }) => {
      if (data.type === "dipper:set-input") told.push(data.value);
    });
    postMessage(${JSON.stringify({ ...PROPS, data, ...more })}, "*");
  `);
  return page;
}

/** The filter values the code has set, once there are this many. */
async function told(page: Page, count: number): Promise<unknown> {
  // The component sandbox forbids evaluating a string as a predicate.
  await page.waitForFunction((minimum: number) => {
    const values: unknown = Reflect.get(globalThis, "told");
    return Array.isArray(values) && values.length >= minimum;
  }, count);
  return page.evaluate("window.told");
}

const salesDays = (amounts: readonly number[]): Rows =>
  amounts.map((amount, i) => ({
    "sales.happened_at.day": `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00.000`,
    "sales.net_revenue": amount,
  }));

it("works out the goal's pace from the days that are over", async () => {
  const options = { goal: 3000, team: "December", milestones: true };
  const page = await draw("goal-tracker", salesDays([100, 100, 1]), { options });
  const pace = page.locator("[data-pace]");
  await pace.waitFor();
  expect(await pace.innerText()).toBe("On pace for 3.1K this month, 100 over.");
  await page.close();

  const firstDay = await draw("goal-tracker", salesDays([1]), { options });
  await firstDay.getByText("It’s too early to tell where this will end.").waitFor();
  await firstDay.close();
}, 60_000);

it("starts the what-if from gross profit, and says when there is nothing to start from", async () => {
  const totals = (revenue: number, profit: number, spend: number): Rows => [
    {
      "blended_performance.net_revenue": revenue,
      "blended_performance.gross_profit": profit,
      "blended_performance.total_ad_spend": spend,
    },
  ];
  const options = { ad_return: 2.5 };
  const page = await draw("what-if", totals(1000, 500, 200), { options });
  await page.getByText("Gross profit after ads").waitFor();
  expect(await page.getByRole("button", { name: "Reset" }).isDisabled()).toBe(true);
  await page.getByLabel("Prices").fill("10");
  // 10% more on every sale, with the same costs.
  await page.getByText("+$100").waitFor();
  await page.getByRole("button", { name: "Reset" }).click();
  await page.getByText("no change").waitFor();
  await page.close();

  const empty = await draw("what-if", totals(0, 0, 0), { options });
  await empty.getByText("No data matches these filters.").waitFor();
  await empty.close();
}, 60_000);

it("moves around the calendar by keyboard, and goes back to the dates it starts with", async () => {
  const date = "2026-12-09";
  const inputs = { range: { operator: "on", date } };
  const page = await draw("sales-calendar", salesDays([5, 9, 3, 8, 1, 7, 2, 6, 4, 5]), { inputs });
  await page.locator("[data-day]").first().waitFor();
  expect(await page.locator("[data-day][tabindex='0']").count()).toBe(1);
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  await page.locator(`[data-day='${date}']`).click();
  expect(await told(page, 2)).toEqual([{ operator: "on", date: "2026-12-03" }, RANGE]);
  await page.close();
}, 60_000);

it("filters to a channel from its button, and not to sessions with no channel", async () => {
  const row = (channel: string | null, sessions: number) => ({
    "visits.marketing_channel": channel,
    "visits.device_type": "mobile",
    "visits.sessions": sessions,
  });
  const page = await draw("traffic-sunburst", [row("Direct", 60), row(null, 40)]);
  await page.getByRole("button", { name: "Direct 60.0%" }).click();
  expect(await page.getByRole("button", { name: "Unknown 40.0%" }).isDisabled()).toBe(true);
  // The left of the inner ring is the slice with no channel.
  const box = await page.locator("[data-sunburst]").boundingBox();
  await page.locator("[data-sunburst]").click({
    position: { x: (box?.width ?? 0) / 2 - (box?.height ?? 0) * 0.27, y: (box?.height ?? 0) / 2 },
  });
  await page.getByRole("tooltip").getByText("Unknown").waitFor();
  expect(await told(page, 1)).toEqual(["Direct"]);
  await page.close();
}, 60_000);
