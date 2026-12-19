// Browser E2E: real chat panel -> SSE stream -> real server -> scripted agent -> live Acme Cube
// query and write-confirmation flow, plus conversation persistence across reloads.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, onTestFinished, test } from "bun:test";
import { readTestStack } from "@dipper/core";
import { openBrowser } from "../test/browser.ts";

async function copyAcmeRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dipper-chat-e2e-repo-"));
  onTestFinished(async () => rm(dir, { recursive: true, force: true }));
  await cp(readTestStack().repoDir, dir, { recursive: true });
  return dir;
}

describe("browser chat end-to-end", () => {
  test("streams a live Cube query answer, confirms a write, and persists after reload", async () => {
    const repoDir = await copyAcmeRepo();
    const browser = await openBrowser({
      email: "maya@acme.com",
      repoDir,
      replies: [
        {
          tool: "run_command",
          args: {
            command: "query.run",
            input: { measures: ["orders.count"] },
          },
        },
        "Acme has processed orders in the live Cube.",
        {
          tool: "run_command",
          args: { command: "command.describe", input: { name: "app.set" } },
        },
        {
          tool: "run_command",
          args: {
            command: "app.set",
            input: { app: "weekly-sales", title: "Sales by week" },
          },
        },
        "Renamed Weekly sales to Sales by week.",
      ],
    });
    const { page } = browser;

    await browser.goto("/");
    const ask = page.locator('button[title^="Ask Dipper"]');
    await ask.waitFor({ timeout: 45_000 });
    await ask.click();

    const panel = page.getByRole("complementary", { name: "Ask Dipper" });
    const composer = panel.getByRole("textbox");
    await composer.waitFor({ timeout: 20_000 });
    await composer.click();
    await composer.fill("How many orders has Acme processed?");
    await panel.getByRole("button", { name: "Send" }).click();

    await panel
      .getByText("Acme has processed orders in the live Cube.")
      .waitFor({ timeout: 30_000 });

    // Second turn triggers a write command that requires explicit confirmation in the UI.
    await composer.click();
    await composer.fill("Rename Weekly sales to Sales by week.");
    await panel.getByRole("button", { name: "Send" }).click();

    const questions = panel.getByRole("form", { name: "The agent's questions" });
    await questions.waitFor({ timeout: 30_000 });
    await questions.getByRole("radio", { name: /Allow/i }).first().click();

    await panel.getByText("Renamed Weekly sales to Sales by week.").waitFor({ timeout: 30_000 });

    // Navigate to the renamed app to confirm the confirmed write persisted to the repo and API,
    // then reopen the saved conversation from Recent history.
    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: "Sales by week" }).waitFor({ timeout: 30_000 });
    await ask.click();
    await panel.getByRole("button", { name: /^Recent/i }).click();
    await page
      .getByRole("group", { name: "Your conversations" })
      .getByRole("menuitem")
      .first()
      .click();
    await panel.getByText("Renamed Weekly sales to Sales by week.").waitFor({ timeout: 20_000 });
    expect(await panel.getByText("Acme has processed orders in the live Cube.").isVisible()).toBe(
      true,
    );

    expect(browser.errors).toEqual([]);
  }, 120_000);
});
