// Browser E2E: app draft review, publish to live repo, and discard without mutating live app, and a
// metric an editor drafts for a developer to publish.
import { describe, expect, test } from "bun:test";
import { memoryStores } from "@dipper/core";
import { copyAcmeRepo, givePriyaWarehouse, openBrowser } from "../test/browser.ts";

describe("browser app drafts", () => {
  test("publishes an app draft to everyone and discards a later draft cleanly", async () => {
    const repoDir = await copyAcmeRepo();
    const browser = await openBrowser({ email: "maya@acme.com", repoDir });
    const { page, origin } = browser;

    // Create a draft on weekly-sales through the real web command API.
    const edited = await page.request.post(`${origin}/api/commands/app.edit`, {
      headers: { origin },
      data: {
        app: "weekly-sales",
        ops: [{ op: "component.update", id: "notes", set: { text: "Draft published note." } }],
      },
    });
    expect(await edited.json()).toMatchObject({ ok: true });

    // Editor opens Weekly sales, sees the draft change, and publishes it.
    await browser.goto("/apps/weekly-sales");
    await page.getByRole("button", { name: /Publish 1 change/i }).waitFor({ timeout: 45_000 });
    await page.getByText("Draft published note.").first().waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: /Publish 1 change/i }).click();
    await page.getByText(/Published\./i).waitFor({ timeout: 20_000 });

    // Viewer sees the published note after reload.
    await browser.signInAs("sam@acme.com");
    await browser.goto("/apps/weekly-sales");
    await page.getByText("Draft published note.").first().waitFor({ timeout: 30_000 });

    // Create a second draft as editor, open Review, and discard it.
    await browser.signInAs("maya@acme.com");
    const second = await page.request.post(`${origin}/api/commands/app.edit`, {
      headers: { origin },
      data: {
        app: "weekly-sales",
        ops: [{ op: "component.update", id: "notes", set: { text: "Should be discarded." } }],
      },
    });
    expect(await second.json()).toMatchObject({ ok: true });

    await browser.goto("/apps/weekly-sales");
    await page.getByText("Should be discarded.").first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Review$/i }).click();
    await page.getByRole("button", { name: /^Discard draft/i }).click();
    await page.getByRole("button", { name: /^Discard$/i }).click();

    await page.getByText("Draft published note.").first().waitFor({ timeout: 20_000 });
    expect(await page.getByText("Should be discarded.").count()).toBe(0);
    expect(browser.errors).toEqual([]);
  }, 120_000);
});

test("an editor with the warehouse scope drafts a metric, and a developer gets to publish it", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const repoDir = await copyAcmeRepo();
  await givePriyaWarehouse(repoDir);
  const browser = await openBrowser({
    email: "priya@acme.com",
    repoDir,
    stores,
    cubeDrafts: true,
  });
  const { page, origin } = browser;
  const drafted = await page.request.post(`${origin}/api/commands/metric.draft`, {
    headers: { origin },
    data: {
      cube: "orders",
      name: "big_orders_drafted",
      title: "Big orders drafted",
      description: "Orders worth over $200.",
      type: "count",
      filter: "{CUBE}.net_revenue_amount > 200",
      format: "number",
      better: "higher",
    },
  });
  expect(await drafted.json()).toMatchObject({ ok: true });

  // Priya's page previews it on real numbers, and leaves publishing to a developer.
  const row = page.getByRole("button", { name: /Big orders drafted.*Draft/ });
  const open = page.getByRole("region", { name: "Draft: Big orders drafted" });
  await browser.goto("/metrics");
  await row.click({ timeout: 45_000 });
  await open.getByText("Orders worth over $200.").waitFor({ timeout: 30_000 });
  await open.getByText("A developer publishes it from this page.").waitFor();
  expect(await open.getByRole("button", { name: "Publish" }).count()).toBe(0);

  await browser.signInAs("dev@acme.com");
  await browser.goto("/metrics");
  await row.click({ timeout: 45_000 });
  await open.getByText(/Last changed by priya@acme\.com/).waitFor();
  await open.getByRole("button", { name: "Publish", disabled: false }).waitFor({ timeout: 30_000 });
  expect(browser.errors).toEqual([]);
}, 120_000);
