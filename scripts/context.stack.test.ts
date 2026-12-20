// Open Context from the app, then exercise the actual command API and private note store.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTestStack, toolEnv } from "@dipper/core";
import { closeServers, startTestServer } from "@dipper/server/testing";
import { expect, onTestFinished, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { copyRepoSnapshot } from "./test/browser-repo.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function verifyDecision(page: Page) {
  await button(page, "New note").click();
  await page.getByRole("combobox", { name: "Note type" }).click();
  await page.getByRole("option", { name: "Decision", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Reorder threshold");
  const body = page.getByLabel("Markdown", { exact: true });
  await body.fill("Allow seven days for delivery.");
  await button(page, "Save privately").click();
  await button(page, "Edit").click();
  await body.fill("Allow ten days for delivery.");
  await button(page, "Save privately").click();
  await button(page, "Verify").click();
  await page.getByLabel(/Evidence for this/).fill("Confirmed the lead time with the buyer.");
  await button(page, "Confirm verification").click();
  await button(page, "Verify again").waitFor();
}

test("a viewer can reach Context from the account menu and verify a private decision", async () => {
  const stack = readTestStack();
  const workDir = await mkdtemp(join(tmpdir(), "dipper-context-"));
  onTestFinished(async () => rm(workDir, { recursive: true, force: true }));
  const dataDir = join(workDir, "data");
  const repoDir = join(workDir, "repo");
  await mkdir(dataDir, { recursive: true });
  await copyRepoSnapshot(stack.repoDir, repoDir);
  const config = { ...stack, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const { origin } = await startTestServer({}, config);
  onTestFinished(closeServers);
  const browser = await chromium.launch({ env: toolEnv("chromium") });
  onTestFinished(async () => browser.close());

  const page = await browser.newPage();
  await page.goto(`${origin}/?as=sam@acme.com`);
  await page.getByRole("button", { name: /^Account/ }).press("Enter");
  await page.getByRole("menuitem", { name: "Context", exact: true }).press("Enter");
  await page.getByRole("link", { name: "Context health" }).click();
  await page.getByRole("link", { name: "All context" }).click();
  await verifyDecision(page);
  await page.reload();
  await button(page, "Verify again").waitFor();
  await page.getByText("Allow ten days for delivery.", { exact: true }).waitFor();
  const link = new URL(page.url());
  expect(link.pathname).toBe("/context");
  expect(link.searchParams.get("note")).toStartWith("note:");

  const other = await browser.newPage();
  link.searchParams.set("as", "maya@acme.com");
  await other.goto(link.href);
  await other.getByRole("alert").getByText("Can’t open note", { exact: true }).waitFor();
  expect(await other.getByText("Reorder threshold", { exact: true }).count()).toBe(0);
}, 90000);
