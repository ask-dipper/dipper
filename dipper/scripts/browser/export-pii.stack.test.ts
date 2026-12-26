// Browser E2E: streaming dataset CSV download from an app tile, and PII contact masking by scope.
import { readFile } from "node:fs/promises";
import { describe, expect, test } from "bun:test";
import { openBrowser, openChat, sendChat } from "../test/browser.ts";

describe("browser CSV export and PII scope boundaries", () => {
  test("downloads a real dataset CSV from Weekly sales", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 45_000 });
    await page.locator("svg").first().waitFor({ timeout: 20_000 });

    const menuButton = page
      .locator('button[aria-label^="Actions for"], button[aria-label="Card actions"]')
      .first();
    await menuButton.waitFor({ timeout: 20_000 });
    await menuButton.click({ force: true });

    const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("menuitem", { name: /^Export CSV$/i }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/\.csv$/i);
    const csv = await readFile(await download.path(), "utf8");
    const lines = csv.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[0]).toContain(",");

    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("masks contact details in chat answer charts for people without the pii scope", async () => {
    const chartReply = {
      tool: "run_command",
      args: {
        command: "answer.chart",
        input: {
          line: "VIP orders by contact",
          how: "Counts the orders of each contact.",
          chart: { type: "bar", x: "contact", y: ["orders"] },
          source: {
            table: {
              columns: [
                { name: "contact", title: "Contact", type: "string" },
                { name: "orders", title: "Orders", type: "number" },
              ],
              rows: [
                { contact: "vip-customer@example.com", orders: 14 },
                { contact: "repeat-buyer@example.com", orders: 9 },
              ],
              truncated: false,
            },
          },
        },
      },
    } as const;

    const chartFor = async (email: string) => {
      const browser = await openBrowser({
        email,
        replies: [chartReply, "Charted VIP orders."],
      });
      await browser.goto("/");
      const panel = await openChat(browser.page);
      await sendChat(panel, "Show VIP orders.");
      await panel.getByText("Charted VIP orders.").waitFor({ timeout: 30_000 });
      return { panel, errors: browser.errors };
    };

    // Priya (no pii scope): contact email is masked in the rendered chat chart.
    const priya = await chartFor("priya@acme.com");
    expect(await priya.panel.getByText("VIP orders by contact").count()).toBe(0);
    expect(await priya.panel.getByText("vip-customer@example.com").count()).toBe(0);
    expect(priya.errors).toEqual([]);

    // Maya (pii scope): contact email is visible unmasked in the rendered chat chart.
    const maya = await chartFor("maya@acme.com");
    await maya.panel.getByText("vip-customer@example.com").first().waitFor({ timeout: 20_000 });
    expect(maya.errors).toEqual([]);
  }, 120_000);
});
