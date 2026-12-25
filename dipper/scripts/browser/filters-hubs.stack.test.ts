/// <reference lib="dom" />
// Browser E2E: dashboard filter re-querying + URL persistence, and hub tab navigation + group
// visibility against Acme's live Cube.
import { describe, expect, test } from "bun:test";
import { openBrowser } from "../test/browser.ts";

describe("browser filters and hubs", () => {
  test("filters Weekly sales by channel, re-queries live Cube, and persists in the URL", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 45_000 });
    await page.locator("svg").first().waitFor({ timeout: 20_000 });

    // Capture the unfiltered Net revenue tile text so we can prove filtering re-queries Cube.
    const channelPill = page.locator('button[aria-label^="Channel,"]');
    await channelPill.waitFor({ timeout: 20_000 });
    const before = await page.locator("main").innerText();

    await channelPill.click();
    const filterPanel = page
      .getByRole("dialog")
      .or(page.locator('[aria-label="Channel filter"]'))
      .first();
    await filterPanel.waitFor({ timeout: 10_000 });
    await filterPanel
      .getByRole("option", { name: /^web$/i })
      .or(filterPanel.getByText(/^web$/i))
      .first()
      .click();
    const apply = page.getByRole("button", { name: /^Apply$/i });
    if (await apply.isVisible()) {
      await apply.click();
    }

    await page.waitForFunction(() => window.location.search.includes("web"), { timeout: 20_000 });
    await page.locator('button[aria-label*="Channel"][aria-label*="web"]').waitFor({
      timeout: 20_000,
    });
    // Wait for the filtered query to settle and confirm the page stayed error-free.
    await page.waitForFunction(
      (previous) => (document.querySelector("main")?.innerText ?? "") !== previous,
      before,
      { timeout: 20_000 },
    );

    // Reloading the filtered URL preserves the Channel = web selection.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator('button[aria-label*="Channel"][aria-label*="web"]').waitFor({
      timeout: 30_000,
    });
    expect(await page.getByText(/Something went wrong|Couldn't load/i).count()).toBe(0);
    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("navigates Sales hub tabs and hides restricted Margins tab from marketing viewers", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    await browser.goto("/hubs/sales");
    const hubNav = page.getByRole("navigation", { name: "Apps in this hub" });
    await hubNav.waitFor({ timeout: 45_000 });

    // Sam (marketing viewer) sees Weekly sales and Products, but never Margins.
    await hubNav.getByRole("link", { name: /Weekly sales/i }).waitFor({ timeout: 15_000 });
    expect(await hubNav.getByRole("link", { name: /Margins/i }).count()).toBe(0);

    await hubNav.getByRole("link", { name: /Weekly sales/i }).click();
    await page.waitForFunction(() => window.location.pathname.includes("weekly-sales"), {
      timeout: 20_000,
    });
    await page.locator("svg").first().waitFor({ timeout: 20_000 });

    // Maya (finance admin) sees the Margins tab inside the same Sales hub.
    await browser.signInAs("maya@acme.com");
    await browser.goto("/hubs/sales");
    await hubNav.waitFor({ timeout: 30_000 });
    await hubNav.getByRole("link", { name: /Margins/i }).click();
    await page.getByText(/Margin by day/i).waitFor({ timeout: 20_000 });

    expect(browser.errors).toEqual([]);
  }, 120_000);
});
