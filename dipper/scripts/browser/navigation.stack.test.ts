/// <reference lib="dom" />
// Browser E2E: Home, Apps, Data, Settings, and role/group access boundaries against
// the real web server, built UI, and Acme's live Cube.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, onTestFinished, test } from "bun:test";
import { readTestStack } from "@dipper/core";
import { startTestServer } from "@dipper/server/testing";
import type { Page } from "playwright";
import { openBrowser, openTestPage } from "../test/browser.ts";

/** Counts the times this page asks for the path. */
function readsOf(path: string, page: Page): () => number {
  let reads = 0;
  page.on("request", (request) => {
    reads += new URL(request.url()).pathname === path ? 1 : 0;
  });
  return () => reads;
}

describe("browser navigation and access boundaries", () => {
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

  // The built page's head asks (page-start.ts), under the server's policy for inline scripts.
  test("opens an app once, with its reads and code asked for before the web app starts", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const { page } = browser;
    const opens = readsOf("/api/commands/app.get", page);
    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 45_000 });
    expect(opens()).toBe(1);
    const early = await page.evaluate(() => {
      const [opened] = performance.getEntriesByType("navigation");
      const parsed = opened instanceof PerformanceNavigationTiming ? opened.domInteractive : 0;
      // The web app's own code runs only once the document is parsed.
      return performance
        .getEntriesByType("resource")
        .filter(({ startTime }) => startTime < parsed)
        .map(({ name }) => new URL(name).pathname);
    });
    expect(early).toContain("/api/commands/app.get");
    expect(early.filter((path) => path.startsWith("/assets/opened-app-"))).toHaveLength(1);
    expect(browser.errors).toEqual([]);
  }, 120_000);

  // index.html asks before the code has loaded, and the page takes that answer.
  test("asks for the session once per page load, signed in, signed out and with the picker", async () => {
    const browser = await openBrowser({ email: "sam@acme.com" });
    const reads = readsOf("/api/session", browser.page);
    await browser.goto("/apps/weekly-sales");
    await browser.page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 45_000 });
    expect(reads()).toBe(1);
    await browser.context.clearCookies();
    await browser.goto("/");
    await browser.page.getByRole("textbox", { name: /email/i }).waitFor({ timeout: 20_000 });
    expect(reads()).toBe(2);

    const dataDir = await mkdtemp(join(tmpdir(), "dipper-browser-e2e-"));
    onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
    const { origin } = await startTestServer(
      {},
      { ...readTestStack(), dataDir, webUrl: "http://127.0.0.1:0" },
    );
    const page = await openTestPage();
    const pickerReads = readsOf("/api/session", page);
    await page.goto(`${origin}/apps/weekly-sales?as=sam@acme.com`);
    await page.getByRole("heading", { name: /Weekly sales/i }).waitFor({ timeout: 20_000 });
    expect(await page.getByText("Viewing as").count()).toBe(1);
    expect(pickerReads()).toBe(1);
  }, 120_000);
});
