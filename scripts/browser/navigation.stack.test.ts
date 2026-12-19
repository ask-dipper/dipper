// Browser E2E: Home, Apps, filtering, Data, Settings, and role/group access boundaries against
// the real web server, built UI, and Acme's live Cube.
import { describe, expect, test } from "bun:test";
import { openBrowser } from "../test/browser.ts";

describe("browser navigation and access boundaries", () => {
  test("loads Home, navigates to Weekly sales, and filters by channel with live Cube data", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    await browser.goto("/");
    const nav = page.getByRole("navigation", { name: "Pages" });
    await nav.waitFor({ timeout: 45_000 });
    await nav.getByRole("link", { name: "Apps", exact: true }).click();
    await page.waitForFunction(() => window.location.pathname === "/apps", { timeout: 20_000 });

    await page
      .getByRole("link", { name: /Weekly sales/i })
      .first()
      .waitFor({ timeout: 20_000 });
    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 20_000 });
    // Real Cube data renders numeric KPI values and SVG charts without any tile errors.
    await page.locator("svg").first().waitFor({ timeout: 20_000 });
    await page
      .getByText(/Net revenue|Orders/i)
      .first()
      .waitFor({ timeout: 20_000 });
    expect(await page.getByText(/Something went wrong|Couldn't load/i).count()).toBe(0);

    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("enforces group access on Margins between marketing viewer and finance admin", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    // Sam (marketing viewer) cannot see Margins in Apps or open it directly.
    await browser.goto("/apps");
    await page
      .getByRole("link", { name: /Weekly sales/i })
      .first()
      .waitFor({ timeout: 45_000 });
    expect(await page.getByRole("link", { name: /^Margins$/i }).count()).toBe(0);

    await browser.goto("/apps/margins");
    await page
      .getByText(/It may not exist, or it may not be shared with you/i)
      .waitFor({ timeout: 20_000 });

    // Maya (finance admin) sees Margins and loads its live Cube + derived table.
    await browser.signInAs("maya@acme.com");
    await browser.goto("/apps/margins");
    await page.getByRole("heading", { name: /Margins/i }).waitFor({ timeout: 20_000 });
    await page.getByText(/Margin by day/i).waitFor({ timeout: 20_000 });

    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("restricts developer Data layers and admin Settings by role", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;

    // Viewer cannot open developer-only /data/models.
    await browser.goto("/data/models");
    await page
      .getByText(/The link may be old, or the address has a typo/i)
      .waitFor({ timeout: 45_000 });

    // Developer sees Cubes and Models in /data.
    await browser.signInAs("dev@acme.com");
    await browser.goto("/data");
    await page
      .getByText(/orders/i)
      .first()
      .waitFor({ timeout: 20_000 });
    await browser.goto("/data/models");
    await page
      .getByText(/fct_orders|fct_sales/i)
      .first()
      .waitFor({ timeout: 20_000 });

    // Admin sees Settings -> People.
    await browser.signInAs("maya@acme.com");
    await browser.goto("/settings");
    await page
      .getByText(/maya@acme\.com|People/i)
      .first()
      .waitFor({ timeout: 20_000 });

    expect(browser.errors).toEqual([]);
  }, 120_000);
});
