// Browser regression for the handoff between Explore, Context and a new chat.
// Cube, the commands, downloaded file and private storage are real. Only the AI responses are scripted.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptedAgent } from "@dipper/agent/testing";
import { readTestStack, toolEnv } from "@dipper/core";
import { Catalogue, Checklist } from "@dipper/core/browser";
import { closeServers, startTestServer } from "@dipper/server/testing";
import { expect, onTestFinished, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { Value } from "typebox/value";

const resumed = "I checked the saved setup choices.";
async function workspace() {
  const config = readTestStack();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-checklist-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  let id = "";
  let checklist: Checklist | undefined;
  const agent = await scriptedAgent({
    repoDir: config.repoDir,
    dataDir,
    cube: config.cube,
    apiUrl: config.cube.apiUrl,
    replies: [
      {
        tool: "run_command",
        args: {
          command: "catalogue.list",
          input: { category: "Collections", library: "In progress" },
        },
      },
      () => ({ tool: "run_command", args: { command: "collection.get", input: { id } } }),
      resumed,
    ],
    onCommand({ command, envelope }) {
      if (!envelope.ok) {
        return;
      }
      if (command === "catalogue.list" && Value.Check(Catalogue, envelope.result)) {
        id = envelope.result[0]?.id ?? "";
      }
      if (command === "collection.get" && Value.Check(Checklist, envelope.result)) {
        checklist = envelope.result;
      }
    },
  });
  const settings = { ...config, dataDir, webUrl: "http://127.0.0.1:0" };
  const { origin } = await startTestServer({ agent, dev: true }, settings);
  onTestFinished(closeServers);
  const browser = await chromium.launch({ env: toolEnv("chromium") });
  onTestFinished(async () => browser.close());
  return { browser, origin, fromChat: () => checklist };
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function markdown(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "definition-of-done.md").click(),
  ]);
  return readFile(await file.path(), "utf8");
}
async function checkStock(page: Page) {
  await page
    .getByRole("link", { name: /Stay ahead of stockouts.*Explore collection/ })
    .press("Enter");
  await button(page, "Start collection").click();
  await button(page, "Reuse an app").click();
  await button(page, "Inventory health").click();
  await page.getByRole("link", { name: "Reusing Inventory health" }).waitFor();
  await button(page, "Skip optional step").click();
  await page.getByText("0 of 2 verified", { exact: true }).first().waitFor();
  const file = await markdown(page);
  expect(file).toContain("Reusing [Inventory health]");
  expect(file).toContain("Skipped");
  await page.getByRole("link", { name: /Low stock warning/ }).click();
  await button(page, "Try once").click();
  await button(page, "Check once").click();
  const panel = page.getByRole("dialog");
  await panel.getByText("No alert was created and no email was sent.").waitFor();
  expect(await panel.innerText()).toMatch(/matches · [\d,]+/u);
  return file;
}

async function verifyDecision(page: Page) {
  await page.getByRole("link", { name: "Add decision" }).click();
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
  await page.getByRole("link", { name: "Open collection" }).click();
  await page.getByRole("link", { name: "Context · 1" }).waitFor();
}

test("a trial and a verified decision leave the same private checklist in Explore, Markdown and chat", async () => {
  const { browser, origin, fromChat } = await workspace();
  const page = await browser.newPage();
  await page.goto(`${origin}/discover?as=sam@acme.com`);
  const original = await checkStock(page);
  await page.goto(`${origin}/discover`);
  await page.getByRole("link", { name: /0 of 2 verified.*Resume setup/ }).press("Enter");
  const url = new URL(page.url());
  await verifyDecision(page);
  await page.reload();
  await page.getByRole("link", { name: "Context · 1" }).waitFor();
  expect(await markdown(page)).toBe(original);
  await button(page, "Continue in chat").click();
  await page.getByText(resumed, { exact: true }).last().waitFor();
  expect(fromChat()).toMatchObject({
    id: url.searchParams.get("item"),
    total: 2,
    verified: 0,
    markdown: original,
  });
  const other = await browser.newPage();
  url.searchParams.set("as", "maya@acme.com");
  await other.goto(url.href);
  await other.getByText("This Discover item is unavailable.", { exact: true }).waitFor();
  expect(await other.getByText("Reorder threshold", { exact: true }).count()).toBe(0);
}, 90000);
